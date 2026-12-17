import { useQuery } from '@tanstack/react-query'
import { CircleAlert, CircleCheck, Film, Upload as UploadIcon } from 'lucide-react'
import { useId, useState, type DragEvent } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Notice,
  ProgressBar,
} from '#/components/ui'
import { cn } from 'cn'
import { formatDuration } from '#/lib/format'
import { fetchLessonPreviewFn, removeLessonVideoFn } from '#/server/courses/functions'
import { mergeLesson, type BuilderLesson, type BuilderUpdate } from './builder-data'
import { EditorSection } from './editor-section'
import { useSaveStatus } from './save-status'
import { useUploads, type LessonUploadState } from './uploads'

export function LessonVideo({
  lesson,
  enabled,
  update,
}: {
  lesson: BuilderLesson
  enabled: boolean
  update: BuilderUpdate
}) {
  const { uploads, start, cancel } = useUploads()
  const upload = uploads[lesson.id]
  const inputId = useId()
  const [over, setOver] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  // Keyed by the video too, so a replaced video gets a fresh player URL.
  const preview = useQuery({
    queryKey: ['lesson-preview', lesson.id, lesson.videoId],
    queryFn: async () => {
      const r = await fetchLessonPreviewFn({ data: { lessonId: lesson.id } })
      return r.ok ? r.embedUrl : null
    },
    enabled: enabled && lesson.videoStatus === 'ready' && Boolean(lesson.videoId),
    // The signed URL lasts an hour.
    staleTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  if (!enabled) {
    return (
      <EditorSection id="lesson-video-heading" title="Video">
        <Notice tone="warning" title="Video uploads need Bunny Stream keys">
          Set BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY on the server to upload lesson videos.
        </Notice>
      </EditorSection>
    )
  }

  const pick = (file: File | undefined) => {
    if (!file) return
    if (file.type && !file.type.startsWith('video/')) {
      setLocalError('Choose a video file, such as an MP4 or MOV.')
      return
    }
    setLocalError(null)
    void start(lesson.id, file)
  }

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault()
    setOver(false)
    pick(e.dataTransfer.files[0])
  }

  const { tone, headline, detail, note, action, uploadProgress, encodeProgress } = videoView(lesson, upload)
  const uploading = uploadProgress !== null
  const Icon = TONE_ICON[tone]
  // A ready video plays here. Without a player URL (still loading aside), the
  // big upload box below stands in, as it does for every other state.
  const showPlayer = tone === 'ready' && (preview.isLoading || Boolean(preview.data))
  const dropHandlers = {
    onDragOver: (e: DragEvent<HTMLLabelElement>) => {
      e.preventDefault()
      setOver(true)
    },
    onDragLeave: () => setOver(false),
    onDrop,
  }
  const fileInput = (
    <input
      id={inputId}
      type="file"
      accept="video/*"
      className="sr-only"
      aria-label={tone === 'empty' ? 'Choose a video file' : 'Replace the video file'}
      onChange={(e) => {
        pick(e.target.files?.[0])
        e.target.value = ''
      }}
    />
  )

  return (
    <EditorSection
      id="lesson-video-heading"
      title="Video"
      description="What students watch in the lesson player."
      action={
        uploading ? (
          <Button variant="secondary" size="sm" onClick={() => cancel(lesson.id)}>
            Cancel upload
          </Button>
        ) : lesson.videoStatus !== 'none' ? (
          <RemoveVideo lesson={lesson} update={update} onSettled={setLocalError} />
        ) : null
      }
    >
      {showPlayer ? (
        <div className="flex flex-col gap-3">
          <div className="relative aspect-video w-full overflow-hidden rounded-cta bg-[#0E0F12]">
            {preview.data ? (
              <iframe
                key={preview.data}
                src={preview.data}
                title={`Preview of ${lesson.title}`}
                className="absolute inset-0 size-full border-0"
                allow="accelerometer; gyroscope; encrypted-media; picture-in-picture; fullscreen"
                referrerPolicy="strict-origin-when-cross-origin"
              />
            ) : null}
          </div>
          <label
            htmlFor={inputId}
            {...dropHandlers}
            className={cn(
              'flex cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-md border-[1.5px] border-dashed border-line-strong bg-surface-raised px-4 py-3 transition-colors hover:bg-surface',
              'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand',
              over && 'border-brand bg-accent hover:bg-accent',
            )}
          >
            <span className="flex min-w-0 flex-[1_1_240px] items-center gap-3">
              <CircleCheck className="size-5 shrink-0 text-success" strokeWidth={1.8} aria-hidden="true" />
              <span className="flex min-w-0 flex-col">
                <span className="font-medium [overflow-wrap:anywhere]">{headline}</span>
                <span className="text-[13px] text-muted-foreground">
                  <span className="font-medium text-success">{detail}</span> · Drop a new file here to replace it.
                </span>
              </span>
            </span>
            <span
              aria-hidden="true"
              className="inline-flex min-h-10 items-center rounded-md border border-line-strong bg-white px-3.5 text-sm font-medium text-ink"
            >
              {action}
            </span>
            {fileInput}
          </label>
        </div>
      ) : (
        <label
          htmlFor={inputId}
          {...dropHandlers}
          className={cn(
            'flex min-h-[260px] cursor-pointer flex-col items-center justify-center gap-3 rounded-cta border-[1.5px] border-dashed px-6 py-10 text-center transition-colors sm:aspect-[16/8] sm:min-h-0',
            'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand',
            tone === 'ready'
              ? 'border-line-strong bg-surface-raised'
              : 'border-line-strong bg-surface-raised hover:bg-surface',
            over && 'border-brand bg-accent hover:bg-accent',
          )}
        >
          <span
            className={cn(
              'flex size-14 items-center justify-center rounded-full',
              tone === 'ready' && 'bg-success-tint text-success',
              tone === 'problem' && 'bg-danger-tint text-danger',
              tone === 'busy' && 'bg-accent text-accent-strong',
              tone === 'empty' && 'bg-white text-muted-foreground shadow-[0_0_0_1px_var(--color-line)]',
            )}
          >
            <Icon className="size-6" strokeWidth={1.8} aria-hidden="true" />
          </span>
          <span className="flex max-w-full flex-col items-center gap-1">
            <span className="font-display text-lg font-semibold [overflow-wrap:anywhere]">{headline}</span>
            {detail ? (
              <span
                className={cn(
                  'text-sm font-medium',
                  tone === 'ready' && 'text-success',
                  tone === 'problem' && 'text-danger',
                  tone === 'busy' && (uploading ? 'text-accent-foreground' : 'text-warning'),
                )}
              >
                {detail}
              </span>
            ) : null}
          </span>
          {uploadProgress !== null ? (
            <ProgressBar value={uploadProgress} label="Upload progress" size="md" className="w-full max-w-80" />
          ) : null}
          {encodeProgress !== null ? (
            <ProgressBar
              value={encodeProgress}
              label="Encoding progress"
              size="md"
              tone="warning"
              className="w-full max-w-80"
            />
          ) : null}
          <span className="max-w-md text-[13px] text-muted-foreground">{note}</span>
          {!uploading ? (
            <span
              aria-hidden="true"
              className="mt-1 inline-flex min-h-10 items-center rounded-md border border-line-strong bg-white px-3.5 text-sm font-medium text-ink"
            >
              {action}
            </span>
          ) : null}
          {fileInput}
        </label>
      )}
      {localError || upload?.error ? (
        <span role="alert" className="-mt-2 text-[13px] font-medium text-danger">
          {localError ?? upload?.error}
        </span>
      ) : null}
    </EditorSection>
  )
}

type Tone = 'empty' | 'busy' | 'ready' | 'problem'

const TONE_ICON = { empty: UploadIcon, busy: Film, ready: CircleCheck, problem: CircleAlert } satisfies Record<
  Tone,
  unknown
>

interface VideoView {
  tone: Tone
  headline: string
  detail: string | null
  note: string
  /** Label on the file picker. */
  action: string
  /** 0-100 while the browser is sending the file, else null. */
  uploadProgress: number | null
  /** 0-100 while Stream is encoding, else null. */
  encodeProgress: number | null
}

/**
 * What the video box says. The browser's own upload wins over the stored
 * status, which lags behind it until the server catches up.
 */
function videoView(lesson: BuilderLesson, upload: LessonUploadState | undefined): VideoView {
  const uploading = upload?.status === 'starting' || upload?.status === 'uploading'
  const processing = lesson.videoStatus === 'processing'
  const encoding = !uploading && (processing || upload?.status === 'done')
  const encodeProgress = encoding ? (processing ? lesson.encodeProgress : 0) : null
  const view = {
    headline: upload?.filename || lesson.videoFilename || 'Video',
    note: 'Drop a new file here to replace it. Uploads go straight to Bunny Stream.',
    action: 'Replace video',
    uploadProgress: null,
    encodeProgress,
  }
  if (upload && uploading) {
    return {
      ...view,
      tone: 'busy',
      detail: `Uploading ${upload.progress}%`,
      note: 'Keep this tab open until the upload finishes. You can edit other lessons meanwhile.',
      uploadProgress: upload.progress,
    }
  }
  if (upload?.status === 'error') {
    return {
      ...view,
      tone: 'problem',
      detail: 'Upload failed',
      note: 'Drop the file again to retry.',
      action: 'Choose file',
    }
  }
  if (lesson.videoStatus === 'ready') {
    const length = lesson.durationSeconds ? ` · ${formatDuration(lesson.durationSeconds)}` : ''
    return { ...view, tone: 'ready', detail: `Ready${length}` }
  }
  if (encoding) {
    return {
      ...view,
      tone: 'busy',
      detail: `Encoding ${encodeProgress}%`,
      note: 'Bunny Stream is preparing the video. This page updates when it is ready.',
    }
  }
  if (lesson.videoStatus === 'failed') {
    return { ...view, tone: 'problem', detail: 'Encoding failed', note: 'Drop the file again to try once more.' }
  }
  if (lesson.videoStatus === 'uploading') {
    return {
      ...view,
      tone: 'problem',
      detail: 'Upload did not finish',
      note: 'Drop the file again to restart the upload.',
    }
  }
  return {
    ...view,
    tone: 'empty',
    headline: 'Drop a video here',
    detail: null,
    note: 'MP4, MOV or WebM. Uploads go straight to Bunny Stream.',
    action: 'Choose file',
  }
}

/** The dialog stays up until the request settles. */
function RemoveVideo({
  lesson,
  update,
  onSettled,
}: {
  lesson: BuilderLesson
  update: BuilderUpdate
  /** Called with the reason it failed, or null once the video is gone. */
  onSettled: (error: string | null) => void
}) {
  const { attempt } = useSaveStatus()
  const { clear } = useUploads()
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)

  const remove = async () => {
    setRemoving(true)
    const r = await attempt(removeLessonVideoFn({ data: { lessonId: lesson.id } }))
    setRemoving(false)
    setOpen(false)
    if (r?.ok) {
      clear(lesson.id)
      update((d) => mergeLesson(d, r.lesson))
      onSettled(null)
    } else {
      onSettled(r?.error ?? 'Could not remove the video. Try again.')
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !removing && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm">
          Remove video
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove video?</DialogTitle>
          <DialogDescription>
            The video will be removed from "{lesson.title}" and deleted from Bunny Stream. The lesson, its text and its
            files stay. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setOpen(false)} disabled={removing}>
            Cancel
          </Button>
          <Button variant="danger" onClick={remove} loading={removing}>
            Remove video
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
