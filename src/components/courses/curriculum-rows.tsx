import { useDroppable } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, MoreHorizontal, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { cn } from 'cn'
import { formatLength, plural } from '#/lib/format'
import type { BuilderLesson, BuilderModule } from './builder-data'
import type { ConfirmDelete } from './curriculum'
import { FreePreviewPill, LessonStatus } from './lesson-status'
import type { LessonUploadState } from './uploads'

export const moduleKey = (id: string) => `m:${id}`
const lessonKey = (id: string) => `l:${id}`
const zoneKey = (id: string) => `z:${id}`

/** "3 lessons · 31 min". */
function moduleMeta(lessons: BuilderLesson[]): string {
  const seconds = lessons.reduce((sum, l) => sum + (l.videoStatus === 'ready' ? (l.durationSeconds ?? 0) : 0), 0)
  return `${plural(lessons.length, 'lesson')}${seconds > 0 ? ` · ${formatLength(seconds)}` : ''}`
}

export function ModuleGroup({
  module: mod,
  index,
  lessons,
  selectedLessonId,
  renaming,
  addingLesson,
  uploads,
  onSelect,
  onRename,
  onRenameDone,
  onRenameCancel,
  onDelete,
  onAddLesson,
}: {
  module: BuilderModule
  index: number
  lessons: BuilderLesson[]
  selectedLessonId: string | null
  renaming: string | null
  addingLesson: boolean
  uploads: Record<string, LessonUploadState>
  onSelect: (id: string) => void
  onRename: (kind: 'module' | 'lesson', id: string) => void
  onRenameDone: (kind: 'module' | 'lesson', id: string, title: string) => void
  onRenameCancel: () => void
  onDelete: (c: ConfirmDelete) => void
  onAddLesson: () => void
}) {
  const sortable = useSortable({ id: moduleKey(mod.id) })
  const zone = useDroppable({ id: zoneKey(mod.id) })
  const style: CSSProperties = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
  }
  const headingId = `module-${mod.id}-heading`

  return (
    <li
      ref={sortable.setNodeRef}
      style={style}
      className={cn(
        'relative border-t border-line-soft bg-white pt-1 first:border-t-0',
        sortable.isDragging && 'z-10 opacity-50',
      )}
    >
      <div className="flex items-center gap-0.5 py-0.5 pr-1.5 pl-1">
        <DragHandle label={`Move module ${mod.title}`} sortable={sortable} />
        {renaming === mod.id ? (
          <InlineTitle
            label="Module title"
            initial={mod.title}
            onDone={(t) => onRenameDone('module', mod.id, t)}
            onCancel={onRenameCancel}
          />
        ) : (
          <div className="flex min-w-0 flex-1 flex-col py-1">
            <h3
              id={headingId}
              className="m-0 truncate font-sans text-[15px] leading-snug font-semibold"
              title={mod.title}
            >
              {index + 1}. {mod.title}
            </h3>
            <span className="text-[13px] leading-snug text-muted-foreground">{moduleMeta(lessons)}</span>
          </div>
        )}
        <RowMenu
          label={`Module ${mod.title} actions`}
          onRename={() => onRename('module', mod.id)}
          onDelete={() => onDelete({ kind: 'module', id: mod.id, title: mod.title, lessons: lessons.length })}
        />
      </div>
      <SortableContext items={lessons.map((l) => lessonKey(l.id))} strategy={verticalListSortingStrategy}>
        <ul ref={zone.setNodeRef} className={cn('m-0 list-none p-0', lessons.length === 0 && 'min-h-2')}>
          {lessons.map((lesson) => (
            <LessonRow
              key={lesson.id}
              lesson={lesson}
              selected={lesson.id === selectedLessonId}
              renaming={renaming === lesson.id}
              upload={uploads[lesson.id]}
              onSelect={() => onSelect(lesson.id)}
              onRename={() => onRename('lesson', lesson.id)}
              onRenameDone={(t) => onRenameDone('lesson', lesson.id, t)}
              onRenameCancel={onRenameCancel}
              onDelete={() => onDelete({ kind: 'lesson', id: lesson.id, title: lesson.title })}
            />
          ))}
        </ul>
      </SortableContext>
      <button
        type="button"
        onClick={onAddLesson}
        disabled={addingLesson}
        className="mb-1.5 flex min-h-11 w-full items-center gap-2 border-0 bg-transparent pr-4 pl-[52px] font-sans text-sm font-medium text-accent-strong hover:bg-surface hover:text-accent-foreground disabled:opacity-60"
      >
        <Plus className="size-4" aria-hidden="true" />
        {addingLesson ? 'Adding lesson…' : 'Add lesson'}
        <span className="sr-only"> to {mod.title}</span>
      </button>
    </li>
  )
}

function LessonRow({
  lesson,
  selected,
  renaming,
  upload,
  onSelect,
  onRename,
  onRenameDone,
  onRenameCancel,
  onDelete,
}: {
  lesson: BuilderLesson
  selected: boolean
  renaming: boolean
  upload: LessonUploadState | undefined
  onSelect: () => void
  onRename: () => void
  onRenameDone: (title: string) => void
  onRenameCancel: () => void
  onDelete: () => void
}) {
  const sortable = useSortable({ id: lessonKey(lesson.id) })
  const style: CSSProperties = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
  }
  return (
    <li
      ref={sortable.setNodeRef}
      style={style}
      data-lesson-id={lesson.id}
      className={cn(
        'group relative flex items-center gap-0.5 bg-white py-0.5 pr-1.5 pl-1',
        selected ? 'bg-line-soft shadow-[inset_3px_0_0_var(--color-accent-strong)]' : 'hover:bg-surface-raised',
        sortable.isDragging && 'z-10 opacity-40',
      )}
    >
      <DragHandle label={`Move lesson ${lesson.title}`} sortable={sortable} />
      {renaming ? (
        <InlineTitle label="Lesson title" initial={lesson.title} onDone={onRenameDone} onCancel={onRenameCancel} />
      ) : (
        <button
          type="button"
          onClick={onSelect}
          aria-current={selected ? 'true' : undefined}
          data-select-key={`lesson:${lesson.id}`}
          className="flex min-h-[54px] min-w-0 flex-1 flex-col items-start justify-center gap-1 rounded-sm border-0 bg-transparent py-1.5 pr-1 text-left font-sans text-ink"
        >
          <span
            className={cn(
              'line-clamp-2 text-[14.5px] leading-snug [overflow-wrap:anywhere]',
              selected ? 'font-semibold' : 'font-medium',
            )}
          >
            {lesson.title}
          </span>
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <LessonStatus lesson={lesson} upload={upload} />
            {lesson.isFreePreview ? <FreePreviewPill /> : null}
          </span>
        </button>
      )}
      <RowMenu label={`Lesson ${lesson.title} actions`} onRename={onRename} onDelete={onDelete} />
    </li>
  )
}

function DragHandle({ label, sortable }: { label: string; sortable: ReturnType<typeof useSortable> }) {
  return (
    <button
      type="button"
      ref={sortable.setActivatorNodeRef}
      aria-label={label}
      className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md border-0 bg-transparent text-subtle hover:bg-surface hover:text-muted-foreground active:cursor-grabbing"
      {...sortable.attributes}
      {...sortable.listeners}
    >
      <GripVertical className="size-[18px]" aria-hidden="true" />
    </button>
  )
}

function RowMenu({ label, onRename, onDelete }: { label: string; onRename: () => void; onDelete: () => void }) {
  // Renaming focuses an input in the row, so do not hand focus back to the trigger.
  const renameChosen = useRef(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        className="flex size-11 shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-surface hover:text-ink"
      >
        <MoreHorizontal className="size-[18px]" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          if (renameChosen.current) e.preventDefault()
          renameChosen.current = false
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            renameChosen.current = true
            onRename()
          }}
        >
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function InlineTitle({
  label,
  initial,
  onDone,
  onCancel,
}: {
  label: string
  initial: string
  onDone: (title: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    // Let the menu finish closing (and returning focus) first.
    const id = setTimeout(() => {
      ref.current?.focus()
      ref.current?.select()
    }, 0)
    return () => clearTimeout(id)
  }, [])
  const finish = (save: boolean) => {
    if (done.current) return
    done.current = true
    if (save) onDone(value)
    else onCancel()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      finish(true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      finish(false)
    }
  }
  return (
    <input
      ref={ref}
      aria-label={label}
      value={value}
      maxLength={160}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(true)}
      className="mx-1 min-h-11 min-w-0 flex-1 rounded-md border border-brand bg-white px-3 font-sans text-[15px] font-medium text-ink outline-2 outline-brand/25"
    />
  )
}
