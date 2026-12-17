import { confirmUploadFn, createUploadFn, type ConfirmUploadResult } from '#/server/courses/functions'

/**
 * Attachments, thumbnails and the logo go straight from the browser to Bunny
 * Storage with a presigned PUT. The app server only signs the upload
 * beforehand (createUploadFn) and checks what arrived (confirmUploadFn).
 */

export type UploadPhase = 'starting' | 'uploading' | 'checking'

export function uploadPhaseLabel(phase: UploadPhase, progress: number): string {
  if (phase === 'uploading') return `Uploading ${progress}%`

  return phase === 'checking' ? 'Checking…' : 'Starting…'
}

export type UploadTarget =
  { kind: 'attachment'; lessonId: string } | { kind: 'course-thumbnail'; courseId: string } | { kind: 'logo' }

export class UploadCancelledError extends Error {
  constructor() {
    super('Upload cancelled')
    this.name = 'UploadCancelledError'
  }
}

export interface DirectUpload<T> {
  promise: Promise<T>
  /** Stops the transfer to storage. Has no effect once checking has started. */
  cancel: () => void
}

const FAILED = 'The upload failed. Check your connection and try again.'

/** PUTs `file` to a presigned URL with exactly the signed headers. */
function put(
  url: string,
  headers: Record<string, string>,
  file: Blob,
  onProgress: (pct: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new UploadCancelledError())
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(99, Math.floor((e.loaded / e.total) * 100)))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve()
      console.error('[upload] storage answered', xhr.status, xhr.responseText.slice(0, 300))
      reject(new Error(xhr.status === 403 ? 'Storage refused the upload. Try again.' : FAILED))
    }
    xhr.onerror = () => reject(new Error(FAILED))
    xhr.onabort = () => reject(new UploadCancelledError())
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(file)
  })
}

/**
 * Runs the whole upload. Rejects with UploadCancelledError when cancelled,
 * or an Error whose message can be shown as it is.
 */
export function startDirectUpload(
  target: UploadTarget,
  file: File,
  callbacks: { onPhase?: (phase: UploadPhase) => void; onProgress?: (pct: number) => void } = {},
): DirectUpload<ConfirmUploadResult> {
  const controller = new AbortController()
  let checking = false
  const promise = (async () => {
    callbacks.onPhase?.('starting')
    const created = await createUploadFn({
      data: {
        kind: target.kind,
        lessonId: target.kind === 'attachment' ? target.lessonId : null,
        courseId: target.kind === 'course-thumbnail' ? target.courseId : null,
        filename: file.name,
        size: file.size,
        contentType: file.type,
      },
    }).catch(() => {
      throw new Error('Could not start the upload. Try again.')
    })
    if (!created.ok) throw new Error(created.error)
    if (controller.signal.aborted) throw new UploadCancelledError()
    callbacks.onPhase?.('uploading')
    callbacks.onProgress?.(0)
    await put(created.url, created.headers, file, (pct) => callbacks.onProgress?.(pct), controller.signal)
    checking = true
    callbacks.onPhase?.('checking')
    callbacks.onProgress?.(100)
    const confirmed = await confirmUploadFn({ data: { uploadId: created.uploadId } }).catch(() => {
      throw new Error('The file was uploaded but could not be checked. Try again.')
    })
    if (!confirmed.ok) throw new Error(confirmed.error)
    return confirmed.upload
  })()
  return {
    promise,
    cancel: () => {
      if (!checking) controller.abort()
    },
  }
}
