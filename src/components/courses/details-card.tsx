import { useNavigate } from '@tanstack/react-router'
import { ImageIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  Notice,
  ProgressBar,
  Textarea,
} from '#/components/ui'
import { IMAGE_ACCEPT } from '#/lib/upload-limits'
import { deleteCourseFn } from '#/server/courses/functions'
import type { BuilderData, BuilderUpdate } from './builder-data'
import { EditorSection } from './editor-section'
import { useDebouncedSave } from './save-status'
import { uploadPhaseLabel } from './direct-upload'
import { THUMBNAIL_SLOT, useUploads } from './uploads'
import { useCourseSave } from './use-course-save'

type TextField = 'title' | 'slug' | 'summary' | 'description' | 'outcomesTitle' | 'outcomesBody'

export function DetailsSections({ data, update }: { data: BuilderData; update: BuilderUpdate }) {
  const { course } = data
  const { save, errors, setErrors } = useCourseSave(data, update)
  const [values, setValues] = useState<Record<TextField, string>>({
    title: course.title,
    slug: course.slug,
    summary: course.summary ?? '',
    description: course.description ?? '',
    outcomesTitle: course.outcomesTitle ?? '',
    outcomesBody: course.outcomesBody ?? '',
  })
  const savers = {
    title: useDebouncedSave(),
    slug: useDebouncedSave(900),
    summary: useDebouncedSave(),
    description: useDebouncedSave(),
    outcomesTitle: useDebouncedSave(),
    outcomesBody: useDebouncedSave(),
  }
  const host = new URL(data.school.storefrontUrl).host

  const bind = (field: TextField) => ({
    value: values[field],
    onChange: (e: { target: { value: string } }) => {
      const value = e.target.value
      setValues((v) => ({ ...v, [field]: value }))
      if (field === 'title' && !value.trim()) {
        savers.title.schedule(() => undefined)
        setErrors((x) => ({ ...x, title: 'Give the course a title.' }))
        return
      }
      savers[field].schedule(() => void save({ [field]: value }))
    },
    onBlur: () => {
      savers[field].flush()
      if (field === 'slug') {
        const clean = values.slug.trim().toLowerCase()
        if (clean !== values.slug) setValues((v) => ({ ...v, slug: clean }))
      }
    },
  })

  return (
    <>
      <EditorSection
        id="course-details-heading"
        title="Details"
        description="What your course page and course cards show."
      >
        <div className="grid gap-5 @[34rem]:grid-cols-2">
          <Field label="Course title" error={errors.title}>
            <Input maxLength={120} {...bind('title')} />
          </Field>
          <Field
            label="Web address"
            hint={<span className="[overflow-wrap:anywhere]">{`${host}/courses/${course.slug}`}</span>}
            error={errors.slug}
          >
            <Input maxLength={80} autoCapitalize="off" spellCheck={false} {...bind('slug')} />
          </Field>
        </div>
        <Field label="Summary" hint="One or two sentences for course cards." error={errors.summary}>
          <Textarea rows={2} maxLength={300} {...bind('summary')} />
        </Field>
        <Field label="Description" hint="The main text on your course page." error={errors.description}>
          <Textarea rows={8} maxLength={20_000} {...bind('description')} />
        </Field>
      </EditorSection>

      <EditorSection
        id="course-outcomes-heading"
        title="Outcomes"
        description="A short list on your course page of what students come away with."
      >
        <Field label="Outcomes heading" hint={'For example "What you\'ll build".'} error={errors.outcomesTitle}>
          <Input maxLength={120} placeholder="What you'll build" {...bind('outcomesTitle')} />
        </Field>
        <Field label="Outcomes" hint="One outcome per line." error={errors.outcomesBody}>
          <Textarea rows={5} maxLength={5_000} {...bind('outcomesBody')} />
        </Field>
      </EditorSection>

      <EditorSection
        id="course-thumbnail-heading"
        title="Thumbnail"
        description="Shown on course cards and when the course is shared."
      >
        <Thumbnail data={data} onRemove={() => save({ removeThumbnail: true })} error={errors.form} />
      </EditorSection>
    </>
  )
}

function Thumbnail({
  data,
  onRemove,
  error: saveError,
}: {
  data: BuilderData
  onRemove: () => Promise<boolean>
  error?: string
}) {
  const { files, startFile, cancelFile, dismissFile } = useUploads()
  const input = useRef<HTMLInputElement>(null)
  const { course } = data
  const upload = files.find((f) => f.slot === THUMBNAIL_SLOT)

  return (
    <div className="flex flex-col gap-4 @[34rem]:flex-row @[34rem]:items-center @[34rem]:gap-6">
      <div className="flex aspect-video w-full max-w-72 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-surface-raised @[34rem]:w-60">
        {course.thumbnailUrl ? (
          <img src={course.thumbnailUrl} alt="" className="size-full object-cover" />
        ) : (
          <ImageIcon className="size-7 text-subtle" aria-hidden="true" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <span className="text-[13px] text-muted-foreground">16:9 works best. PNG, JPEG or WebP, up to 5 MB.</span>
        {!data.features.storage ? (
          <span className="text-[13px] font-medium text-warning-strong">Image uploads need Bunny Storage keys.</span>
        ) : upload && upload.phase !== 'error' ? (
          <div className="flex max-w-80 flex-col gap-2" aria-live="polite">
            <span className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate text-muted-foreground">{upload.name}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {uploadPhaseLabel(upload.phase, upload.progress)}
              </span>
            </span>
            <ProgressBar
              value={upload.phase === 'checking' ? 100 : upload.progress}
              label="Thumbnail upload progress"
              size="md"
            />
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => cancelFile(upload.id)}
                disabled={upload.phase === 'checking'}
              >
                Cancel upload
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (upload) dismissFile(upload.id)
                input.current?.click()
              }}
            >
              {course.thumbnailPath ? 'Replace image' : 'Upload image'}
            </Button>
            {course.thumbnailPath ? (
              <Button variant="ghost" size="sm" onClick={() => void onRemove()}>
                Remove
              </Button>
            ) : null}
            <input
              ref={input}
              type="file"
              accept={IMAGE_ACCEPT}
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) startFile({ kind: 'course-thumbnail', courseId: course.id }, file)
                e.target.value = ''
              }}
            />
          </div>
        )}
        {upload?.phase === 'error' || saveError ? (
          <span role="alert" className="text-[13px] font-medium text-danger">
            {upload?.phase === 'error' ? upload.error : saveError}
          </span>
        ) : null}
      </div>
    </div>
  )
}

export function DeleteCourseSection({ courseId, title }: { courseId: string; title: string }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      const r = await deleteCourseFn({ data: { courseId } })
      if (!r.ok) return setError(r.error)
      setOpen(false)
      await navigate({ to: '/admin/courses' })
    } catch {
      setError('Could not delete the course. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <EditorSection id="course-danger-heading" title="Danger zone" tone="danger">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="m-0 max-w-md text-sm text-muted-foreground">
          Delete this course with all its modules, lessons, videos and files. This cannot be undone.
        </p>
        <Dialog
          open={open}
          onOpenChange={(o) => {
            setOpen(o)
            if (!o) setError(null)
          }}
        >
          <DialogTrigger asChild>
            <Button variant="secondary" className="border-danger/40 text-danger hover:border-danger hover:text-danger">
              Delete course
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete course?</DialogTitle>
              <DialogDescription>
                "{title}" and all its modules, lessons, videos and files will be deleted. This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            {error ? (
              <Notice tone="danger" urgent>
                {error}
              </Notice>
            ) : null}
            <DialogFooter>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={remove} loading={busy}>
                Delete course
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </EditorSection>
  )
}
