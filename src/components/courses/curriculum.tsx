import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { GripVertical, Plus, SlidersHorizontal } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Notice,
} from '#/components/ui'
import { cn } from 'cn'
import { plural } from '#/lib/format'
import {
  addLessonFn,
  addModuleFn,
  deleteLessonFn,
  deleteModuleFn,
  renameModuleFn,
  reorderCurriculumFn,
  updateLessonFn,
} from '#/server/courses/functions'
import { ModuleGroup, moduleKey } from './curriculum-rows'
import {
  mergeLesson,
  patchModule,
  type BuilderData,
  type BuilderLesson,
  type BuilderModule,
  type BuilderUpdate,
} from './builder-data'
import { useSaveStatus } from './save-status'
import { useUploads } from './uploads'

type Layout = Array<{ id: string; lessonIds: string[] }>

const rawId = (key: UniqueIdentifier) => String(key).slice(2)
const kindOf = (key: UniqueIdentifier) => String(key)[0] as 'm' | 'l' | 'z'

const toLayout = (modules: BuilderModule[]): Layout =>
  modules.map((m) => ({ id: m.id, lessonIds: m.lessons.map((l) => l.id) }))

const sameLayout = (a: Layout, b: Layout) => JSON.stringify(a) === JSON.stringify(b)

/** Rebuilds the module tree in `layout` order, updating positions and module ids. */
function applyLayout(d: BuilderData, layout: Layout): BuilderData {
  const modulesById = new Map(d.modules.map((m) => [m.id, m]))
  const lessonsById = new Map(d.modules.flatMap((m) => m.lessons).map((l) => [l.id, l]))
  return {
    ...d,
    modules: layout.map((entry, mi) => ({
      ...modulesById.get(entry.id)!,
      position: mi,
      lessons: entry.lessonIds.map((id, li) => ({ ...lessonsById.get(id)!, moduleId: entry.id, position: li })),
    })),
  }
}

const collision: CollisionDetection = (args) => {
  const dragging = kindOf(args.active.id)
  const droppableContainers = args.droppableContainers.filter((c) =>
    dragging === 'm' ? kindOf(c.id) === 'm' : kindOf(c.id) !== 'm',
  )
  if (dragging === 'l' && args.pointerCoordinates) {
    const within = pointerWithin({ ...args, droppableContainers })
    const lessonHits = within.filter((c) => kindOf(c.id) === 'l' && c.id !== args.active.id)
    if (lessonHits.length) return lessonHits
    if (within.length) return within
  }
  return closestCenter({ ...args, droppableContainers })
}

export type ConfirmDelete = { kind: 'module' | 'lesson'; id: string; title: string; lessons?: number }

export function Curriculum({
  data,
  update,
  selectedLessonId,
  detailsSelected,
  listView,
  onSelect,
  confirm,
  setConfirm,
  onRemoved,
}: {
  data: BuilderData
  update: BuilderUpdate
  selectedLessonId: string | null
  detailsSelected: boolean
  /**
   * Small screens are showing the list rather than an editor, so the
   * implicit Course details selection is only highlighted on wide screens.
   */
  listView: boolean
  onSelect: (target: { lessonId: string } | 'details') => void
  /** Pending delete confirmation; the editor's delete button sets it too. */
  confirm: ConfirmDelete | null
  setConfirm: (c: ConfirmDelete | null) => void
  /** Called after lessons were deleted, before the cache drops them from the next render. */
  onRemoved: (lessonIds: string[]) => void
}) {
  const { track, attempt } = useSaveStatus()
  const { uploads } = useUploads()
  const [dragLayout, setDragLayout] = useState<Layout | null>(null)
  const [activeKey, setActiveKey] = useState<UniqueIdentifier | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const baseLayout = useMemo(() => toLayout(data.modules), [data.modules])
  const layout = dragLayout ?? baseLayout
  const modulesById = useMemo(() => new Map(data.modules.map((m) => [m.id, m])), [data.modules])
  const lessonsById = useMemo(
    () => new Map(data.modules.flatMap((m) => m.lessons).map((l) => [l.id, l])),
    [data.modules],
  )

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const nameOf = (key: UniqueIdentifier | undefined | null): string => {
    if (!key) return ''
    const id = rawId(key)
    if (kindOf(key) === 'l') return `lesson "${lessonsById.get(id)?.title ?? ''}"`
    return `module "${modulesById.get(id)?.title ?? ''}"`
  }
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${nameOf(active.id)} is over ${nameOf(over.id)}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `Dropped ${nameOf(active.id)}.` : `${nameOf(active.id)} dropped.`),
    onDragCancel: ({ active }) => `Cancelled. ${nameOf(active.id)} was not moved.`,
  }

  const containerOf = (l: Layout, key: UniqueIdentifier): string | null => {
    if (kindOf(key) === 'z' || kindOf(key) === 'm') return rawId(key)
    const id = rawId(key)
    return l.find((m) => m.lessonIds.includes(id))?.id ?? null
  }

  function onDragStart(e: DragStartEvent) {
    setActiveKey(e.active.id)
    setDragLayout(baseLayout)
    setError(null)
  }

  function onDragOver({ active, over }: DragOverEvent) {
    if (!over || kindOf(active.id) !== 'l') return
    setDragLayout((prev) => {
      const l = prev ?? baseLayout
      const from = containerOf(l, active.id)
      const to = containerOf(l, over.id)
      if (!from || !to || from === to) return prev
      const id = rawId(active.id)
      const target = l.find((m) => m.id === to)!
      const overIndex = kindOf(over.id) === 'l' ? target.lessonIds.indexOf(rawId(over.id)) : -1
      const index = overIndex >= 0 ? overIndex : target.lessonIds.length
      return l.map((m) => {
        if (m.id === from) return { ...m, lessonIds: m.lessonIds.filter((x) => x !== id) }
        if (m.id === to) {
          const ids = [...m.lessonIds]
          ids.splice(index, 0, id)
          return { ...m, lessonIds: ids }
        }
        return m
      })
    })
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setActiveKey(null)
    const l = dragLayout ?? baseLayout
    setDragLayout(null)
    if (!over) return
    let next = l
    if (kindOf(active.id) === 'm') {
      const from = l.findIndex((m) => m.id === rawId(active.id))
      const to = l.findIndex((m) => m.id === containerOf(l, over.id))
      if (from >= 0 && to >= 0 && from !== to) next = arrayMove(l, from, to)
    } else {
      const container = containerOf(l, active.id)
      const entry = l.find((m) => m.id === container)
      if (entry && kindOf(over.id) === 'l') {
        const from = entry.lessonIds.indexOf(rawId(active.id))
        const to = entry.lessonIds.indexOf(rawId(over.id))
        if (from >= 0 && to >= 0 && from !== to) {
          next = l.map((m) => (m.id === entry.id ? { ...m, lessonIds: arrayMove(m.lessonIds, from, to) } : m))
        }
      }
    }
    if (sameLayout(next, baseLayout)) return
    const previous = baseLayout
    update((d) => applyLayout(d, next))
    void track(reorderCurriculumFn({ data: { courseId: data.course.id, modules: next } }))
      .then((r) => {
        if (!r.ok) throw new Error(r.error)
      })
      .catch((err: unknown) => {
        update((d) => applyLayout(d, previous))
        setError(err instanceof Error && err.message ? err.message : 'Could not save the new order.')
      })
  }

  async function addModule() {
    setBusy('module')
    setError(null)
    try {
      const r = await track(addModuleFn({ data: { courseId: data.course.id } }))
      if (!r.ok) return setError(r.error)
      update((d) => ({ ...d, modules: [...d.modules, { ...r.module, lessons: [] }] }))
      setRenaming(r.module.id)
    } catch {
      setError('Could not add a module. Try again.')
    } finally {
      setBusy(null)
    }
  }

  async function addLesson(moduleId: string) {
    setBusy(`lesson:${moduleId}`)
    setError(null)
    try {
      const r = await track(addLessonFn({ data: { moduleId } }))
      if (!r.ok) return setError(r.error)
      update((d) =>
        patchModule(d, moduleId, (m) => ({ ...m, lessons: [...m.lessons, { ...r.lesson, attachments: [] }] })),
      )
      onSelect({ lessonId: r.lesson.id })
    } catch {
      setError('Could not add a lesson. Try again.')
    } finally {
      setBusy(null)
    }
  }

  async function rename(kind: 'module' | 'lesson', id: string, title: string) {
    setRenaming(null)
    const clean = title.trim()
    const before = kind === 'module' ? modulesById.get(id)?.title : lessonsById.get(id)?.title
    if (!clean || clean === before) return
    setError(null)
    if (kind === 'module') {
      update((d) => patchModule(d, id, (m) => ({ ...m, title: clean })))
      const r = await attempt(renameModuleFn({ data: { moduleId: id, title: clean } }))
      if (!r?.ok) {
        update((d) => patchModule(d, id, (m) => ({ ...m, title: before ?? m.title })))
        setError(r?.error ?? 'Could not rename the module.')
      }
    } else {
      const lesson = lessonsById.get(id)
      if (!lesson) return
      update((d) => mergeLesson(d, { ...lesson, title: clean }))
      const r = await attempt(updateLessonFn({ data: { lessonId: id, title: clean } }))
      if (!r?.ok) {
        update((d) => mergeLesson(d, lesson))
        setError(r?.error ?? 'Could not rename the lesson.')
      }
    }
  }

  async function confirmDelete() {
    if (!confirm) return
    setBusy('delete')
    setError(null)
    try {
      if (confirm.kind === 'module') {
        const r = await track(deleteModuleFn({ data: { moduleId: confirm.id } }))
        if (!r.ok) return setError(r.error)
        const removed = modulesById.get(confirm.id)?.lessons.map((l) => l.id) ?? []
        onRemoved(removed)
        update((d) => ({ ...d, modules: d.modules.filter((m) => m.id !== confirm.id) }))
      } else {
        const r = await track(deleteLessonFn({ data: { lessonId: confirm.id } }))
        if (!r.ok) return setError(r.error)
        onRemoved([confirm.id])
        update((d) => ({
          ...d,
          modules: d.modules.map((m) => ({ ...m, lessons: m.lessons.filter((l) => l.id !== confirm.id) })),
        }))
      }
      setConfirm(null)
    } catch {
      setError('Could not delete. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const activeLesson = activeKey && kindOf(activeKey) === 'l' ? lessonsById.get(rawId(activeKey)) : null
  const activeModule = activeKey && kindOf(activeKey) === 'm' ? modulesById.get(rawId(activeKey)) : null

  const lessonCount = data.modules.reduce((n, m) => n + m.lessons.length, 0)

  return (
    <div className="flex flex-col pb-6">
      <button
        type="button"
        onClick={() => onSelect('details')}
        aria-current={detailsSelected ? 'true' : undefined}
        data-select-key="details"
        className={cn(
          'group flex min-h-[68px] w-full items-center gap-3 border-0 bg-white px-4 py-2.5 text-left font-sans text-ink hover:bg-surface-raised',
          detailsSelected &&
            (listView
              ? 'min-[900px]:bg-line-soft min-[900px]:shadow-[inset_3px_0_0_var(--color-accent-strong)]'
              : 'bg-line-soft shadow-[inset_3px_0_0_var(--color-accent-strong)] hover:bg-line-soft'),
        )}
      >
        <span className="flex w-9 shrink-0 items-center justify-center text-muted-foreground">
          <SlidersHorizontal className="size-5" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span
            className={cn('text-[15px] leading-snug', detailsSelected && !listView ? 'font-semibold' : 'font-medium')}
          >
            Course details
          </span>
          <span className="truncate text-[13px] text-muted-foreground">{data.course.priceLabel}</span>
        </span>
      </button>

      <section aria-labelledby="curriculum-heading" className="flex flex-col">
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 pt-4 pb-3">
          <div className="flex min-w-0 flex-col">
            <h2 id="curriculum-heading" className="m-0 text-base leading-tight font-semibold">
              Curriculum
            </h2>
            <span className="text-[13px] text-muted-foreground">
              {plural(data.modules.length, 'module')} · {plural(lessonCount, 'lesson')}
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={addModule} loading={busy === 'module'}>
            {busy === 'module' ? null : <Plus className="size-4" aria-hidden="true" />}
            Add module
          </Button>
        </div>
        {error ? (
          <div className="px-3 pt-1 pb-2">
            <Notice tone="danger" urgent>
              {error}
            </Notice>
          </div>
        ) : null}
        {data.modules.length === 0 ? (
          <div className="mx-3 mt-2 flex flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong px-5 py-8 text-center">
            <h3 className="m-0 text-base font-semibold">No modules yet</h3>
            <p className="m-0 text-sm text-muted-foreground">
              Group your lessons into modules. Add the first one, then add lessons to it.
            </p>
          </div>
        ) : (
          <DndContext
            id={`curriculum-${data.course.id}`}
            sensors={sensors}
            collisionDetection={collision}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragEnd={onDragEnd}
            onDragCancel={() => {
              setActiveKey(null)
              setDragLayout(null)
            }}
            accessibility={{
              announcements,
              screenReaderInstructions: {
                draggable:
                  'To move, press Space or Enter on the handle, use the arrow keys, then press Space or Enter again to drop. Press Escape to cancel.',
              },
            }}
          >
            <SortableContext items={layout.map((m) => moduleKey(m.id))} strategy={verticalListSortingStrategy}>
              <ol className="m-0 list-none p-0">
                {layout.map((entry, index) => {
                  const mod = modulesById.get(entry.id)
                  if (!mod) return null
                  const lessons = entry.lessonIds
                    .map((id) => lessonsById.get(id))
                    .filter((l): l is BuilderLesson => !!l)
                  return (
                    <ModuleGroup
                      key={mod.id}
                      module={mod}
                      index={index}
                      lessons={lessons}
                      selectedLessonId={selectedLessonId}
                      renaming={renaming}
                      addingLesson={busy === `lesson:${mod.id}`}
                      uploads={uploads}
                      onSelect={(lessonId) => onSelect({ lessonId })}
                      onRename={(_kind, id) => setRenaming(id)}
                      onRenameDone={rename}
                      onRenameCancel={() => setRenaming(null)}
                      onDelete={setConfirm}
                      onAddLesson={() => addLesson(mod.id)}
                    />
                  )
                })}
              </ol>
            </SortableContext>
            <DragOverlay>
              {activeLesson ? (
                <div className="flex items-center gap-2.5 rounded-md border border-line bg-white py-3 pr-4 pl-3 text-[15px] font-medium shadow-lg">
                  <GripVertical className="size-[18px] shrink-0 text-subtle" aria-hidden="true" />
                  <span className="truncate">{activeLesson.title}</span>
                </div>
              ) : activeModule ? (
                <div className="flex items-center gap-2.5 rounded-md border border-line bg-surface-raised py-3.5 pr-4 pl-3 text-[15px] font-semibold shadow-lg">
                  <GripVertical className="size-[18px] shrink-0 text-subtle" aria-hidden="true" />
                  <span className="truncate">{activeModule.title}</span>
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
        <div className={cn('px-3 pt-3', data.modules.length === 0 && 'hidden')}>
          <button
            type="button"
            onClick={addModule}
            disabled={busy === 'module'}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md border border-dashed border-line-strong bg-transparent font-sans text-[15px] font-medium text-accent-strong hover:border-accent-strong/50 hover:bg-accent/50 disabled:opacity-60"
          >
            <Plus className="size-4" aria-hidden="true" />
            {busy === 'module' ? 'Adding module…' : 'Add module'}
          </button>
        </div>
      </section>

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirm?.kind === 'module' ? 'Delete module?' : 'Delete lesson?'}</DialogTitle>
            <DialogDescription>
              {confirm?.kind === 'module'
                ? `"${confirm.title}" and its ${plural(confirm.lessons ?? 0, 'lesson')} will be deleted, with their videos and files. This cannot be undone.`
                : `"${confirm?.title ?? ''}" will be deleted, with its video and files. This cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmDelete} loading={busy === 'delete'}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
