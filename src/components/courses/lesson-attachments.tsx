import { CircleAlert, FileText, Paperclip, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button, Notice, ProgressBar } from '#/components/ui'
import type { Attachment } from '#/db/schema'
import { cn } from 'cn'
import { formatBytes } from '#/lib/format'
import { deleteAttachmentFn } from '#/server/courses/functions'
import { addAttachment, patchLesson, type BuilderLesson, type BuilderUpdate } from './builder-data'
import { uploadPhaseLabel } from './direct-upload'
import { EditorSection } from './editor-section'
import { useSaveStatus } from './save-status'
import { lessonSlot, useUploads, type FileUploadState } from './uploads'

export function LessonAttachments({
  lesson,
  enabled,
  update,
}: {
  lesson: BuilderLesson
  enabled: boolean
  update: BuilderUpdate
}) {
  const { attempt } = useSaveStatus()
  const { files, startFile, cancelFile, dismissFile } = useUploads()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const pending = files.filter((f) => f.slot === lessonSlot(lesson.id))

  function upload(list: FileList | null) {
    if (!list?.length) return
    setError(null)
    for (const file of Array.from(list)) startFile({ kind: 'attachment', lessonId: lesson.id }, file)
  }

  async function remove(a: Attachment) {
    setError(null)
    update((d) => patchLesson(d, lesson.id, (l) => ({ ...l, attachments: l.attachments.filter((x) => x.id !== a.id) })))
    const r = await attempt(deleteAttachmentFn({ data: { attachmentId: a.id } }))
    if (!r?.ok) {
      update((d) => addAttachment(d, a))
      setError(r && !r.ok ? r.error : 'Could not remove the file. Try again.')
    }
  }

  const empty = lesson.attachments.length === 0 && pending.length === 0

  return (
    <EditorSection
      id="lesson-attachments-heading"
      title="Attachments"
      description="Slides, code or notes for this lesson. Up to 50 MB each."
      action={
        enabled ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => input.current?.click()}>
              <Paperclip className="size-4" aria-hidden="true" />
              Add file
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                upload(e.target.files)
                e.target.value = ''
              }}
            />
          </>
        ) : null
      }
    >
      {!enabled ? (
        <Notice tone="warning" title="Attachments need Bunny Storage keys">
          Set BUNNY_STORAGE_* and BUNNY_CDN_* on the server to attach files to lessons.
        </Notice>
      ) : empty ? (
        <p className="m-0 rounded-md border border-dashed border-line-strong px-4 py-5 text-center text-sm text-muted-foreground">
          No files yet. Add slides, starter code or notes students can download.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {lesson.attachments.map((a) => (
            <li
              key={a.id}
              className="flex min-h-14 items-center gap-3 border-b border-line-soft py-1.5 last:border-b-0"
            >
              <span className="flex shrink-0 text-muted-foreground">
                <FileText className="size-5" aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{a.name}</span>
                <span className="text-[13px] text-muted-foreground">{formatBytes(a.sizeBytes)}</span>
              </span>
              <button
                type="button"
                aria-label={`Remove ${a.name}`}
                onClick={() => void remove(a)}
                className="flex size-11 shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-surface hover:text-danger"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </li>
          ))}
          {pending.map((f) => (
            <PendingFile key={f.id} file={f} onCancel={() => cancelFile(f.id)} onDismiss={() => dismissFile(f.id)} />
          ))}
        </ul>
      )}
      {error ? (
        <span role="alert" className="text-[13px] font-medium text-danger">
          {error}
        </span>
      ) : null}
    </EditorSection>
  )
}

function PendingFile({
  file,
  onCancel,
  onDismiss,
}: {
  file: FileUploadState
  onCancel: () => void
  onDismiss: () => void
}) {
  const failed = file.phase === 'error'
  const status = file.phase === 'error' ? 'Not uploaded' : uploadPhaseLabel(file.phase, file.progress)

  return (
    <li className="flex min-h-14 items-center gap-3 border-b border-line-soft py-1.5 last:border-b-0">
      <span className={cn('flex shrink-0', failed ? 'text-danger' : 'text-subtle')}>
        {failed ? (
          <CircleAlert className="size-5" aria-hidden="true" />
        ) : (
          <FileText className="size-5" aria-hidden="true" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-baseline justify-between gap-3">
          <span className={cn('truncate', failed ? 'font-medium text-ink' : 'text-muted-foreground')}>{file.name}</span>
          <span
            className={cn(
              'shrink-0 text-[13px] tabular-nums',
              failed ? 'font-medium text-danger' : 'text-muted-foreground',
            )}
          >
            {status}
          </span>
        </span>
        {failed ? (
          <span role="alert" className="text-[13px] text-danger">
            {file.error}
          </span>
        ) : (
          <ProgressBar
            value={file.phase === 'checking' ? 100 : file.progress}
            label={`Upload progress for ${file.name}`}
            size="sm"
          />
        )}
      </span>
      {failed ? (
        <button
          type="button"
          aria-label={`Dismiss ${file.name}`}
          onClick={onDismiss}
          className="flex size-11 shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-surface hover:text-ink"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={onCancel}
          disabled={file.phase === 'checking'}
          aria-label={`Cancel upload of ${file.name}`}
        >
          Cancel
        </Button>
      )}
    </li>
  )
}
