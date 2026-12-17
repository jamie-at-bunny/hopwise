import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Upload } from 'tus-js-client'
import { createId } from '#/lib/id'
import { precheckUpload } from '#/lib/upload-limits'
import { createLessonUploadFn } from '#/server/courses/functions'
import { addAttachment, mergeLesson, patchCourse, type BuilderUpdate } from './builder-data'
import { UploadCancelledError, startDirectUpload, type UploadPhase, type UploadTarget } from './direct-upload'

/**
 * Upload state lives above the editor pane so an upload keeps going (and
 * keeps reporting progress) while the creator edits another lesson. Lesson
 * videos go to Bunny Stream over TUS; attachments and the thumbnail go to
 * Bunny Storage (./direct-upload).
 */

/** An attachment or thumbnail upload. `slot` is `lesson:{id}` or `thumbnail`. */
export interface FileUploadState {
  id: string
  slot: string
  name: string
  size: number
  phase: UploadPhase | 'error'
  /** 0-100 while uploading. */
  progress: number
  error?: string
}

export const lessonSlot = (lessonId: string) => `lesson:${lessonId}`
export const THUMBNAIL_SLOT = 'thumbnail'

export interface LessonUploadState {
  filename: string
  /** 0-100. */
  progress: number
  status: 'starting' | 'uploading' | 'done' | 'error'
  error?: string
}

interface UploadsValue {
  uploads: Record<string, LessonUploadState>
  start: (lessonId: string, file: File) => Promise<void>
  cancel: (lessonId: string) => void
  /** Forget a finished upload once the server has caught up. */
  clear: (lessonId: string) => void
  files: FileUploadState[]
  startFile: (target: Exclude<UploadTarget, { kind: 'logo' }>, file: File) => void
  cancelFile: (id: string) => void
  dismissFile: (id: string) => void
}

const UploadsContext = createContext<UploadsValue | null>(null)

export function UploadsProvider({ update, children }: { update: BuilderUpdate; children: ReactNode }) {
  const [uploads, setUploads] = useState<Record<string, LessonUploadState>>({})
  const active = useRef(new Map<string, Upload>())
  const [files, setFiles] = useState<FileUploadState[]>([])
  const fileCancels = useRef(new Map<string, () => void>())

  const patchFile = useCallback((id: string, patch: Partial<FileUploadState> | null) => {
    setFiles((prev) =>
      patch === null ? prev.filter((f) => f.id !== id) : prev.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    )
  }, [])

  const startFile = useCallback(
    (target: Exclude<UploadTarget, { kind: 'logo' }>, file: File) => {
      const id = createId(12)
      const slot = target.kind === 'attachment' ? lessonSlot(target.lessonId) : THUMBNAIL_SLOT
      const problem = precheckUpload(target.kind === 'attachment' ? 'attachment' : 'image', file)
      const entry: FileUploadState = {
        id,
        slot,
        name: file.name,
        size: file.size,
        phase: problem ? 'error' : 'starting',
        progress: 0,
        error: problem ?? undefined,
      }
      // One thumbnail at a time: a new one replaces the one in flight.
      setFiles((prev) => {
        if (slot !== THUMBNAIL_SLOT) return [...prev, entry]
        for (const f of prev) if (f.slot === THUMBNAIL_SLOT) fileCancels.current.get(f.id)?.()
        return [...prev.filter((f) => f.slot !== THUMBNAIL_SLOT), entry]
      })
      if (problem) return
      const upload = startDirectUpload(target, file, {
        onPhase: (phase) => patchFile(id, { phase }),
        onProgress: (progress) => patchFile(id, { progress }),
      })
      fileCancels.current.set(id, upload.cancel)
      upload.promise
        .then((result) => {
          if (result.kind === 'attachment') update((d) => addAttachment(d, result.attachment))
          else update((d) => patchCourse(d, { thumbnailPath: result.path, thumbnailUrl: result.url }))
          patchFile(id, null)
        })
        .catch((error: unknown) => {
          if (error instanceof UploadCancelledError) return patchFile(id, null)
          patchFile(id, {
            phase: 'error',
            error: error instanceof Error ? error.message : 'The upload failed. Try again.',
          })
        })
        .finally(() => fileCancels.current.delete(id))
    },
    [patchFile, update],
  )

  const cancelFile = useCallback((id: string) => fileCancels.current.get(id)?.(), [])
  const dismissFile = useCallback((id: string) => patchFile(id, null), [patchFile])

  const set = useCallback((lessonId: string, patch: Partial<LessonUploadState> | null) => {
    setUploads((prev) => {
      if (patch === null) {
        const { [lessonId]: _gone, ...rest } = prev
        return rest
      }
      const current = prev[lessonId] ?? { filename: '', progress: 0, status: 'starting' as const }
      return { ...prev, [lessonId]: { ...current, ...patch } }
    })
  }, [])

  const start = useCallback(
    async (lessonId: string, file: File) => {
      active.current
        .get(lessonId)
        ?.abort(true)
        .catch(() => {})
      active.current.delete(lessonId)
      set(lessonId, { filename: file.name, progress: 0, status: 'starting', error: undefined })
      let params: Awaited<ReturnType<typeof createLessonUploadFn>>
      try {
        params = await createLessonUploadFn({ data: { lessonId, filename: file.name } })
      } catch {
        set(lessonId, { status: 'error', error: 'Could not start the upload. Try again.' })
        return
      }
      if (!params.ok) {
        set(lessonId, { status: 'error', error: params.error })
        return
      }
      const { lesson, tus } = params
      update((d) => mergeLesson(d, lesson))
      const { Upload: TusUpload } = await import('tus-js-client')
      let lastPct = -1
      const upload = new TusUpload(file, {
        endpoint: tus.endpoint,
        retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
        chunkSize: 50 * 1024 * 1024,
        headers: {
          AuthorizationSignature: tus.signature,
          AuthorizationExpire: String(tus.expire),
          VideoId: tus.videoId,
          LibraryId: String(tus.libraryId),
        },
        metadata: { filetype: file.type || 'video/mp4', title: lesson.title },
        onProgress: (sent, total) => {
          const pct = total > 0 ? Math.floor((sent / total) * 100) : 0
          if (pct !== lastPct) {
            lastPct = pct
            set(lessonId, { progress: pct, status: 'uploading' })
          }
        },
        onSuccess: () => {
          active.current.delete(lessonId)
          set(lessonId, { progress: 100, status: 'done' })
        },
        onError: (error) => {
          active.current.delete(lessonId)
          console.error('[upload] failed:', error)
          set(lessonId, { status: 'error', error: 'The upload failed. Check your connection and try again.' })
        },
      })
      active.current.set(lessonId, upload)
      set(lessonId, { status: 'uploading' })
      upload.start()
    },
    [set, update],
  )

  const cancel = useCallback(
    (lessonId: string) => {
      active.current
        .get(lessonId)
        ?.abort(true)
        .catch(() => {})
      active.current.delete(lessonId)
      set(lessonId, null)
    },
    [set],
  )

  const clear = useCallback((lessonId: string) => set(lessonId, null), [set])

  // Leaving the page would kill running uploads.
  const running =
    Object.values(uploads).some((u) => u.status === 'uploading' || u.status === 'starting') ||
    files.some((f) => f.phase !== 'error')
  useEffect(() => {
    if (!running) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [running])

  useEffect(() => {
    const map = active.current
    const cancels = fileCancels.current
    return () => {
      for (const upload of map.values()) upload.abort().catch(() => {})
      for (const cancel of cancels.values()) cancel()
    }
  }, [])

  const value = useMemo(
    () => ({ uploads, start, cancel, clear, files, startFile, cancelFile, dismissFile }),
    [uploads, start, cancel, clear, files, startFile, cancelFile, dismissFile],
  )

  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>
}

export function useUploads(): UploadsValue {
  const ctx = useContext(UploadsContext)
  if (!ctx) throw new Error('useUploads needs UploadsProvider')
  return ctx
}
