import { Link, useRouter } from '@tanstack/react-router'
import { ChevronLeft } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  CourseStatusBadge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Notice,
  buttonVariants,
} from '#/components/ui'
import { cn } from 'cn'
import {
  fetchCourseBuilder,
  publishCourseFn,
  refreshLessonVideoFn,
  unpublishCourseFn,
} from '#/server/courses/functions'
import { findLesson, mergeLesson, patchCourse, publishHint, useBuilder } from './builder-data'
import { CourseSettings } from './course-settings'
import { Curriculum, type ConfirmDelete } from './curriculum'
import { LessonEditor } from './lesson-panel'
import { SaveIndicator, SaveStatusProvider, useSaveStatus } from './save-status'
import { UploadsProvider, useUploads } from './uploads'

/**
 * What the builder shows, as kept in the URL: `?lesson=<id>` opens a lesson,
 * `?view=details` opens Course details, and neither shows Course details on
 * wide screens and the list on small ones (like a mail app).
 */
export interface BuilderSearch {
  lesson?: string
  view?: 'details'
}

export type BuilderNavigate = (search: BuilderSearch, options?: { replace?: boolean }) => void

/** Below this width the builder shows one pane at a time. Keep in step with `min-[900px]:`. */
const NARROW_QUERY = '(max-width: 899.98px)'

export function CourseBuilder({
  courseId,
  search,
  navigate,
}: {
  courseId: string
  search: BuilderSearch
  navigate: BuilderNavigate
}) {
  const { update } = useBuilder(courseId)
  return (
    <SaveStatusProvider>
      <UploadsProvider update={update}>
        <Builder courseId={courseId} search={search} navigate={navigate} />
      </UploadsProvider>
    </SaveStatusProvider>
  )
}

const POLL_MS = 4000

function Builder({
  courseId,
  search: urlSearch,
  navigate,
}: {
  courseId: string
  search: BuilderSearch
  navigate: BuilderNavigate
}) {
  const router = useRouter()
  const { data, update } = useBuilder(courseId)
  const { uploads, clear } = useUploads()
  const { track } = useSaveStatus()
  const allLessons = useMemo(() => data.modules.flatMap((m) => m.lessons), [data.modules])
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState<string | null>(null)
  const [confirmUnpublish, setConfirmUnpublish] = useState(false)
  const [pollError, setPollError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmDelete | null>(null)

  // The URL is the source of truth. `pending` shows a choice at once while
  // the router commits it, so a deleted lesson never flashes Course details.
  const [pending, setPending] = useState<BuilderSearch | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the pending choice whenever the URL catches up
  useEffect(() => setPending(null), [urlSearch.lesson, urlSearch.view])
  const search = pending ?? urlSearch
  const selected = findLesson(data, search.lesson ?? null)
  const open = Boolean(search.lesson || search.view)
  const selectionKey = selected ? `lesson:${selected.id}` : 'details'

  const editorPane = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focusEditor = useRef(false)
  const focusList = useRef<string | null>(null)
  /** The editor was opened from the list view, so "Back" can step back in history. */
  const openedFromList = useRef(false)

  const select = useCallback(
    (next: BuilderSearch, options?: { replace?: boolean; fromList?: boolean }) => {
      const narrow = typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches
      if (options?.fromList !== false) openedFromList.current = !open
      focusEditor.current = narrow
      if (next.lesson !== urlSearch.lesson || next.view !== urlSearch.view) setPending(next)
      navigate(next, { replace: options?.replace })
    },
    [navigate, open, urlSearch.lesson, urlSearch.view],
  )

  const back = useCallback(() => {
    focusList.current = selectionKey
    if (openedFromList.current) {
      openedFromList.current = false
      router.history.back()
    } else {
      if (urlSearch.lesson || urlSearch.view) setPending({})
      navigate({})
    }
  }, [navigate, router, selectionKey, urlSearch.lesson, urlSearch.view])

  // A new selection starts at the top of the editor; on small screens the
  // editor's heading takes focus so screen readers land on what opened.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each new selection, which is what the deps name
  useLayoutEffect(() => {
    if (editorPane.current) editorPane.current.scrollTop = 0
    if (focusEditor.current) {
      focusEditor.current = false
      heading.current?.focus({ preventScroll: true })
    }
  }, [selectionKey, open])

  // Back on the list (small screens): return focus to the item that was open.
  useEffect(() => {
    if (open || !focusList.current) return
    const key = focusList.current
    focusList.current = null
    document.querySelector<HTMLElement>(`[data-select-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: false })
  }, [open])

  const flatIndex = selected ? allLessons.findIndex((l) => l.id === selected.id) : -1
  const selectedModuleIndex = selected ? data.modules.findIndex((m) => m.id === selected.moduleId) : -1
  const selectedModule = selectedModuleIndex >= 0 ? data.modules[selectedModuleIndex] : undefined

  /** After a delete: move to the neighbouring lesson, or to Course details. */
  const onRemoved = useCallback(
    (removed: string[]) => {
      if (!selected || !removed.includes(selected.id)) return
      const gone = new Set(removed)
      const index = allLessons.findIndex((l) => l.id === selected.id)
      const after = allLessons.slice(index + 1).find((l) => !gone.has(l.id))
      const before = allLessons
        .slice(0, index)
        .reverse()
        .find((l) => !gone.has(l.id))
      const next = after ?? before
      select(next ? { lesson: next.id } : { view: 'details' }, { replace: true, fromList: false })
    },
    [allLessons, selected, select],
  )

  // Poll Stream while videos encode (webhooks cannot reach local dev, and
  // this is a safety net in production).
  const watched = data.features.stream
    ? allLessons
        .filter(
          (l) => l.videoStatus === 'processing' || (l.videoStatus === 'uploading' && uploads[l.id]?.status === 'done'),
        )
        .map((l) => l.id)
    : []
  const watchKey = watched.join(',')
  const inFlight = useRef(false)
  useEffect(() => {
    if (!watchKey) return
    const ids = watchKey.split(',')
    const tick = async () => {
      if (inFlight.current) return
      inFlight.current = true
      try {
        const results = await Promise.all(
          ids.map(async (lessonId) => {
            const r = await refreshLessonVideoFn({ data: { lessonId } }).catch(() => null)
            if (r?.ok) update((d) => mergeLesson(d, r.lesson))
            return r
          }),
        )
        const failed = results.find((r) => !r?.ok)
        if (failed) {
          setPollError(failed && !failed.ok ? failed.error : 'Could not check video status.')
          // Stream could not be asked; webhook updates still land in the database.
          const fresh = await fetchCourseBuilder({ data: { courseId } }).catch(() => null)
          if (fresh) {
            const lessons = fresh.modules.flatMap((m) => m.lessons)
            update((d) => lessons.reduce((acc, l) => mergeLesson(acc, l), d))
          }
        } else {
          setPollError(null)
        }
      } finally {
        inFlight.current = false
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), POLL_MS)
    return () => clearInterval(timer)
  }, [watchKey, update, courseId])

  // Drop finished uploads once the server has moved past "uploading".
  useEffect(() => {
    for (const l of allLessons) {
      if (uploads[l.id]?.status === 'done' && l.videoStatus !== 'uploading') clear(l.id)
    }
  }, [allLessons, uploads, clear])

  const hint = publishHint(data)
  const { course } = data

  async function setPublished(published: boolean) {
    setPublishing(true)
    setPublishError(null)
    try {
      const change = published ? publishCourseFn : unpublishCourseFn
      const r = await track(change({ data: { courseId } }))
      if (r.ok) update((d) => patchCourse(d, r.course))
      else setPublishError(r.error)
      setConfirmUnpublish(false)
    } catch {
      setPublishError(`Could not ${published ? 'publish' : 'unpublish'} the course. Try again.`)
    } finally {
      setPublishing(false)
    }
  }

  const showHint = !publishError && course.status === 'draft' && hint
  const showPollError = pollError && watched.length > 0

  return (
    <div className="flex min-h-page-dvh flex-col bg-surface text-ink min-[900px]:h-page-dvh min-[900px]:overflow-hidden">
      <header className="flex flex-none flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line bg-white px-4 py-2.5 sm:px-6 min-[900px]:py-3">
        <div className="flex min-w-0 flex-[1_1_260px] items-center gap-2.5">
          <Link
            to="/admin/courses"
            className="-ml-1.5 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-1.5 font-medium text-muted-foreground no-underline hover:text-ink"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            Courses
          </Link>
          <span aria-hidden="true" className="text-separator">
            /
          </span>
          <h1 className="m-0 min-w-0 truncate text-lg leading-tight font-semibold sm:text-xl" title={course.title}>
            {course.title}
          </h1>
          <CourseStatusBadge status={course.status} />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <SaveIndicator />
          <a
            href={course.previewUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'secondary' })}
          >
            Preview
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          {course.status === 'published' ? (
            <Button variant="secondary" onClick={() => setConfirmUnpublish(true)}>
              Unpublish
            </Button>
          ) : (
            <Button
              onClick={() => void setPublished(true)}
              loading={publishing}
              aria-describedby={hint ? 'publish-hint' : undefined}
            >
              Publish course
            </Button>
          )}
        </div>
      </header>

      {publishError || showHint || showPollError ? (
        <div className="flex flex-none flex-col gap-2 border-b border-line bg-surface-raised px-4 py-2.5 sm:px-6">
          {publishError ? (
            <Notice tone="warning" title="This course cannot be published yet" urgent>
              {publishError}
            </Notice>
          ) : showHint ? (
            <p id="publish-hint" className="m-0 text-[13px] text-muted-foreground">
              <span className="font-medium text-ink-soft">Draft.</span> {hint}
            </p>
          ) : null}
          {showPollError ? (
            <Notice tone="warning" title="Could not check video status with Bunny Stream">
              {pollError} Status updates from Stream webhooks still appear here.
            </Notice>
          ) : null}
        </div>
      ) : null}

      <main id="main" className="flex min-h-0 flex-1">
        <nav
          aria-label="Course outline"
          className={cn(
            'w-full flex-col bg-white min-[900px]:flex min-[900px]:w-[344px] min-[900px]:shrink-0 min-[900px]:overflow-y-auto min-[900px]:overscroll-contain min-[900px]:border-r min-[900px]:border-line xl:w-[372px]',
            open ? 'hidden' : 'flex',
          )}
        >
          <Curriculum
            data={data}
            update={update}
            selectedLessonId={selected?.id ?? null}
            detailsSelected={!selected}
            listView={!open}
            onSelect={(target) => select(target === 'details' ? { view: 'details' } : { lesson: target.lessonId })}
            confirm={confirm}
            setConfirm={setConfirm}
            onRemoved={onRemoved}
          />
        </nav>

        <div
          ref={editorPane}
          className={cn(
            'min-w-0 flex-1 bg-surface min-[900px]:block min-[900px]:overflow-y-auto min-[900px]:overscroll-contain',
            open ? 'block' : 'hidden',
          )}
        >
          <div className="@container mx-auto w-full max-w-[824px] px-4 pt-4 pb-16 sm:px-8 sm:pt-8">
            {selected ? (
              <LessonEditor
                key={selected.id}
                lesson={selected}
                moduleLabel={selectedModule ? `Module ${selectedModuleIndex + 1} · ${selectedModule.title}` : 'Lesson'}
                data={data}
                update={update}
                previousId={allLessons[flatIndex - 1]?.id ?? null}
                nextId={allLessons[flatIndex + 1]?.id ?? null}
                onSelect={(lessonId) => select({ lesson: lessonId }, { fromList: false })}
                onDelete={() => setConfirm({ kind: 'lesson', id: selected.id, title: selected.title })}
                onBack={back}
                headingRef={heading}
              />
            ) : (
              <CourseSettings data={data} update={update} onBack={back} headingRef={heading} />
            )}
          </div>
        </div>
      </main>

      <Dialog open={confirmUnpublish} onOpenChange={setConfirmUnpublish}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unpublish course?</DialogTitle>
            <DialogDescription>
              It will no longer be listed on your site and new students cannot buy or enrol. You can publish it again at
              any time.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirmUnpublish(false)}>
              Cancel
            </Button>
            <Button onClick={() => void setPublished(false)} loading={publishing}>
              Unpublish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
