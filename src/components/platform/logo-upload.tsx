import { ImageUp, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  UploadCancelledError,
  startDirectUpload,
  uploadPhaseLabel,
  type DirectUpload,
  type UploadPhase,
} from '#/components/courses/direct-upload'
import { Button, ProgressBar } from '#/components/ui'
import { IMAGE_ACCEPT, precheckUpload } from '#/lib/upload-limits'
import type { ConfirmUploadResult } from '#/server/courses/functions'

export interface UploadedImage {
  path: string
  url: string
}

/** Confirming the upload sets it as the school's logo, so it is live on the site without saving the form. */
export function LogoUpload({
  previewUrl,
  brandColor,
  onUploaded,
  onRemove,
  error: externalError,
}: {
  previewUrl: string | null
  brandColor: string
  onUploaded: (image: UploadedImage) => void
  onRemove: (() => void) | null
  error?: string
}) {
  const inputId = useId()
  const hintId = useId()
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<DirectUpload<ConfirmUploadResult> | null>(null)
  const [phase, setPhase] = useState<UploadPhase | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [uploaded, setUploaded] = useState(false)
  const busy = phase !== null

  useEffect(() => () => current.current?.cancel(), [])

  async function onFile(file: File | undefined) {
    if (input.current) input.current.value = ''
    if (!file) return
    setError(null)
    setUploaded(false)
    const problem = precheckUpload('image', file)
    if (problem) return setError(problem)
    setProgress(0)
    const upload = startDirectUpload({ kind: 'logo' }, file, { onPhase: setPhase, onProgress: setProgress })
    current.current = upload
    try {
      const result = await upload.promise
      if (result.kind !== 'attachment') {
        onUploaded({ path: result.path, url: result.url ?? '' })
        setUploaded(true)
      }
    } catch (e) {
      if (!(e instanceof UploadCancelledError)) {
        setError(e instanceof Error ? e.message : 'The logo did not upload. Try again.')
      }
    } finally {
      if (current.current === upload) current.current = null
      setPhase(null)
    }
  }

  const label = phase ? uploadPhaseLabel(phase, progress) : previewUrl ? 'Replace logo' : 'Upload logo'
  const shown = error ?? externalError

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium" id={`${inputId}-label`}>
        Logo
      </span>
      <div className="flex flex-wrap items-center gap-3.5 rounded-cta border-[1.5px] border-dashed border-line-strong bg-surface-raised p-3.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt="Current logo"
            className="size-11 shrink-0 rounded-md border border-line bg-white object-contain"
          />
        ) : (
          <span aria-hidden="true" className="block size-11 shrink-0 rounded-md" style={{ background: brandColor }} />
        )}
        <label htmlFor={inputId} className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col justify-center">
          <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-ink tabular-nums">
            <ImageUp className="size-4 text-muted-foreground" aria-hidden="true" />
            {label}
          </span>
          {busy ? (
            <ProgressBar
              value={phase === 'checking' ? 100 : progress}
              label="Logo upload progress"
              className="mt-1 w-full max-w-60"
            />
          ) : (
            <span id={hintId} className="text-[13px] text-muted-foreground">
              {uploaded ? 'Logo updated on your site' : 'PNG, JPEG or WebP, up to 5 MB'}
            </span>
          )}
        </label>
        <input
          ref={input}
          id={inputId}
          type="file"
          accept={IMAGE_ACCEPT}
          className="sr-only"
          aria-describedby={hintId}
          disabled={busy}
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        {busy ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => current.current?.cancel()}
            disabled={phase === 'checking'}
          >
            Cancel
          </Button>
        ) : onRemove ? (
          <Button variant="ghost" size="sm" onClick={onRemove} aria-label="Remove logo">
            <Trash2 className="size-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {shown ? (
        <span role="alert" className="text-[13px] font-medium text-danger">
          {shown}
        </span>
      ) : null}
    </div>
  )
}
