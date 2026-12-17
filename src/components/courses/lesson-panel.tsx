import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { useState, type Ref } from 'react'
import { CheckboxRow, Field, Input, Textarea } from '#/components/ui'
import { cn } from 'cn'
import { updateLessonFn } from '#/server/courses/functions'
import { mergeLesson, patchLesson, type BuilderData, type BuilderLesson, type BuilderUpdate } from './builder-data'
import { EditorHeader, EditorSection } from './editor-section'
import { LessonAttachments } from './lesson-attachments'
import { FreePreviewPill, LessonStatus } from './lesson-status'
import { LessonVideo } from './lesson-video'
import { RichTextEditor } from './rich-text-editor'
import { useDebouncedSave, useSaveStatus } from './save-status'
import { useUploads } from './uploads'

const iconButton =
  'flex size-11 items-center justify-center rounded-md border border-line-strong bg-white text-muted-foreground hover:border-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:border-line-strong disabled:hover:text-muted-foreground'

/**
 * Render with `key={lesson.id}` so drafts and pending saves belong to one
 * lesson; unmounting flushes them.
 */
export function LessonEditor({
  lesson,
  moduleLabel,
  data,
  update,
  previousId,
  nextId,
  onSelect,
  onDelete,
  onBack,
  headingRef,
}: {
  lesson: BuilderLesson
  /** "Module 2 · Jumping and gravity". */
  moduleLabel: string
  data: BuilderData
  update: BuilderUpdate
  previousId: string | null
  nextId: string | null
  onSelect: (lessonId: string) => void
  onDelete: () => void
  onBack: () => void
  headingRef?: Ref<HTMLHeadingElement>
}) {
  const { attempt } = useSaveStatus()
  const { uploads } = useUploads()
  const [title, setTitle] = useState(lesson.title)
  const [description, setDescription] = useState(lesson.description ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const titleSave = useDebouncedSave()
  const descriptionSave = useDebouncedSave()
  const contentSave = useDebouncedSave()

  async function save(patch: {
    title?: string
    description?: string
    content?: string | null
    isFreePreview?: boolean
  }) {
    const field = Object.keys(patch)[0]!
    const r = await attempt(updateLessonFn({ data: { lessonId: lesson.id, ...patch } }))
    if (r?.ok) {
      setErrors((e) => ({ ...e, [field]: '' }))
      update((d) => mergeLesson(d, r.lesson))
    } else {
      setErrors((e) => ({
        ...e,
        [r && !r.ok && r.field ? r.field : field]: r && !r.ok ? r.error : 'Could not save. Try again.',
      }))
    }
  }

  return (
    <article aria-labelledby="editor-heading" className="flex flex-col gap-6">
      <EditorHeader
        onBack={onBack}
        headingRef={headingRef}
        eyebrow={moduleLabel}
        title={lesson.title}
        meta={
          <>
            <LessonStatus lesson={lesson} upload={uploads[lesson.id]} />
            {lesson.isFreePreview ? <FreePreviewPill /> : null}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className={iconButton}
              disabled={!previousId}
              onClick={() => previousId && onSelect(previousId)}
              aria-label="Previous lesson"
              title="Previous lesson"
            >
              <ArrowUp className="size-[18px]" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={iconButton}
              disabled={!nextId}
              onClick={() => nextId && onSelect(nextId)}
              aria-label="Next lesson"
              title="Next lesson"
            >
              <ArrowDown className="size-[18px]" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={cn(iconButton, 'hover:border-danger/40 hover:text-danger')}
              onClick={onDelete}
              aria-label="Delete lesson"
              title="Delete lesson"
            >
              <Trash2 className="size-[18px]" aria-hidden="true" />
            </button>
          </>
        }
      />

      <LessonVideo lesson={lesson} enabled={data.features.stream} update={update} />

      <EditorSection id="lesson-details-heading" title="Title and description">
        <Field label="Title" error={errors.title || undefined}>
          <Input
            value={title}
            maxLength={160}
            onChange={(e) => {
              const value = e.target.value
              setTitle(value)
              if (value.trim()) {
                setErrors((x) => ({ ...x, title: '' }))
                update((d) => patchLesson(d, lesson.id, { title: value.trim() }))
                titleSave.schedule(() => void save({ title: value }))
              } else {
                setErrors((x) => ({ ...x, title: 'Give the lesson a title.' }))
              }
            }}
            onBlur={titleSave.flush}
          />
        </Field>
        <Field
          label="Description"
          hint="A short summary. Shown under the video, and to people who have not bought the course yet."
          error={errors.description || undefined}
        >
          <Textarea
            rows={4}
            value={description}
            maxLength={10_000}
            placeholder="What this lesson covers, and anything students should have ready."
            onChange={(e) => {
              const value = e.target.value
              setDescription(value)
              descriptionSave.schedule(() => void save({ description: value }))
            }}
            onBlur={descriptionSave.flush}
          />
        </Field>
      </EditorSection>

      <EditorSection
        id="lesson-notes-heading"
        title="Lesson notes"
        description="Write-ups, steps, links and code. Shown under the video, only to students who can watch this lesson."
      >
        <RichTextEditor
          initial={lesson.content}
          labelledBy="lesson-notes-heading"
          invalid={Boolean(errors.content)}
          onChange={(doc) => {
            // Serialise once per pause in typing, not on every keystroke.
            contentSave.schedule(() => {
              const content = JSON.stringify(doc)
              update((d) => patchLesson(d, lesson.id, { content }))
              void save({ content })
            })
          }}
          onBlur={contentSave.flush}
        />
        {errors.content ? (
          <p role="alert" className="m-0 -mt-2 text-[13px] font-medium text-danger">
            {errors.content}
          </p>
        ) : null}
      </EditorSection>

      <LessonAttachments lesson={lesson} enabled={data.features.storage} update={update} />

      <EditorSection id="lesson-access-heading" title="Access">
        <div>
          <CheckboxRow
            label="Free preview lesson"
            hint="Anyone can watch it on your course page, without buying the course."
            checked={lesson.isFreePreview}
            onCheckedChange={(checked) => {
              const isFreePreview = checked === true
              update((d) => patchLesson(d, lesson.id, { isFreePreview }))
              void save({ isFreePreview })
            }}
          />
          {errors.isFreePreview ? (
            <p className="m-0 text-[13px] font-medium text-danger">{errors.isFreePreview}</p>
          ) : null}
        </div>
      </EditorSection>
    </article>
  )
}
