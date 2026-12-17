import { Link, useLocation } from '@tanstack/react-router'
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { ButtonLink } from '#/components/ui/button'
import { BrandMark } from '#/components/ui/logo'
import { ProgressBar } from '#/components/ui/progress-bar'
import { cn } from 'cn'
import { formatDuration, plural } from '#/lib/format'
import { publicPathOf } from '#/lib/hosts'
import type { SiteContextData } from '#/server/guards'
import type { CurriculumModule, LessonData } from '#/server/storefront/types'

export function LessonTopBar({
  data,
  site,
  completedCount,
  showProgress,
}: {
  data: LessonData
  site: SiteContextData
  completedCount: number
  showProgress: boolean
}) {
  const location = useLocation()
  const percent = data.lessonCount ? (completedCount / data.lessonCount) * 100 : 0

  return (
    <header className="flex items-center justify-between gap-3 border-b border-header-line px-4 py-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-x-4">
        <Link
          to="/"
          activeOptions={{ exact: true }}
          className="hidden min-h-11 min-w-0 shrink items-center no-underline md:flex"
        >
          <BrandMark name={site.school.name} logoUrl={site.school.logoUrl} size="sm" />
        </Link>
        <span className="hidden text-separator md:inline" aria-hidden="true">
          /
        </span>
        <Link
          to="/courses/$courseSlug"
          params={{ courseSlug: data.course.slug }}
          className="inline-flex min-h-11 min-w-0 items-center gap-1 font-semibold text-ink no-underline hover:text-ink hover:underline"
        >
          <ChevronLeft className="size-4 shrink-0 text-muted-foreground md:hidden" aria-hidden="true" />
          <span className="sr-only">Back to </span>
          <span className="truncate">{data.course.title}</span>
        </Link>
      </div>
      <div className="flex shrink-0 items-center gap-x-5">
        {site.user ? (
          <Link
            to="/library"
            className="hidden min-h-11 items-center font-medium text-ink no-underline hover:text-ink hover:underline md:inline-flex"
          >
            My courses
          </Link>
        ) : (
          <ButtonLink variant="secondary" to="/sign-in" search={{ redirect: publicPathOf(location) }}>
            Sign in
          </ButtonLink>
        )}
        {showProgress ? (
          <>
            <span className="text-sm whitespace-nowrap text-muted-foreground md:hidden">
              {completedCount}/{data.lessonCount}
              <span className="sr-only"> lessons complete</span>
            </span>
            <div className="hidden min-w-[220px] items-center gap-3 md:flex">
              <span className="text-sm whitespace-nowrap text-muted-foreground">
                {completedCount} of {data.lessonCount} complete
              </span>
              <ProgressBar value={percent} size="md" label="Course progress" className="flex-1" />
            </div>
          </>
        ) : null}
      </div>
    </header>
  )
}

export function LessonLayout({ main, aside }: { main: ReactNode; aside: ReactNode }) {
  return (
    <div className="flex flex-1 flex-wrap">
      <main id="main" className="flex min-w-0 flex-[999_1_640px] flex-col gap-6 px-4 py-6 sm:px-8 sm:py-7">
        {main}
      </main>
      {aside}
    </div>
  )
}

export function LessonHeading({ data, as: Tag }: { data: LessonData; as: 'h1' | 'h2' }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">
        Module {data.lesson.moduleNumber} · Lesson {data.lesson.number}
        {data.lesson.durationSeconds ? ` · ${formatDuration(data.lesson.durationSeconds)}` : ''}
      </span>
      <Tag className="m-0 text-[26px] leading-tight font-bold sm:text-[30px]">{data.lesson.title}</Tag>
    </div>
  )
}

export function LessonDescription({ text }: { text: string | null }) {
  if (!text) return null

  return <p className="m-0 max-w-[720px] leading-[1.65] whitespace-pre-line text-ink-soft">{text}</p>
}

export function LessonSidebar({
  courseSlug,
  modules,
  currentId,
  completed,
  showFree,
}: {
  courseSlug: string
  modules: CurriculumModule[]
  currentId: string
  completed: Set<string>
  showFree: boolean
}) {
  const currentModule = modules.findIndex((m) => m.lessons.some((l) => l.id === currentId))

  return (
    <aside
      aria-label="Course contents"
      className="min-w-0 flex-[1_1_340px] border-t border-header-line bg-surface-raised py-6 lg:border-t-0 lg:border-l"
    >
      <h2 className="m-0 mb-1 px-6 text-[17px] font-semibold">Course contents</h2>
      {modules.map((m, i) => (
        <details key={m.id} open={i <= Math.max(currentModule, 0) + 1} className="group">
          <summary className="flex min-h-11 cursor-pointer list-none flex-col justify-center px-6 pt-4 pb-2.5 text-[13px] font-semibold tracking-[0.05em] text-muted-foreground uppercase [&::-webkit-details-marker]:hidden">
            {i + 1}. {m.title}
            <span className="pt-1 text-sm font-normal tracking-normal normal-case group-open:hidden">
              {plural(m.lessons.length, 'lesson')}
            </span>
          </summary>
          <ul className="m-0 list-none p-0">
            {m.lessons.map((l) => {
              const current = l.id === currentId
              const done = completed.has(l.id)
              return (
                <li key={l.id}>
                  <Link
                    to="/learn/$courseSlug/$lessonId"
                    params={{ courseSlug, lessonId: l.id }}
                    aria-current={current ? 'page' : undefined}
                    className={cn(
                      'flex min-h-12 items-center gap-3 px-6 py-2 text-ink no-underline hover:bg-white hover:text-ink',
                      current && 'bg-white font-semibold shadow-[inset_3px_0_0_var(--brand)]',
                    )}
                  >
                    <LessonIcon current={current} done={done} locked={l.locked} />
                    <span className="flex-1">{l.title}</span>
                    <span className="text-[13px] font-normal text-muted-foreground">
                      {showFree && l.isFreePreview
                        ? 'Free'
                        : l.durationSeconds
                          ? formatDuration(l.durationSeconds)
                          : ''}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </details>
      ))}
    </aside>
  )
}

function LessonIcon({ current, done, locked }: { current: boolean; done: boolean; locked: boolean }) {
  if (locked) {
    return (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#9A9A93"
        strokeWidth="2"
        aria-label="Locked"
        role="img"
        className="shrink-0"
      >
        <rect x="5" y="11" width="14" height="9" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
    )
  }
  if (done) {
    return (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#1F7A4D"
        strokeWidth="2.2"
        aria-label="Completed"
        role="img"
        className="shrink-0"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12l3 3 5-6" />
      </svg>
    )
  }
  if (current) {
    return (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="var(--brand)"
        strokeWidth="2.2"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M10 8.5v7l5.5-3.5z" />
      </svg>
    )
  }
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#9A9A93"
      strokeWidth="2"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="9" />
    </svg>
  )
}

export function LessonPrevNext({ data }: { data: LessonData }) {
  const { previous, next, course } = data
  if (!previous && !next) return null

  return (
    <nav
      aria-label="Lessons"
      className="flex max-w-[720px] flex-wrap justify-between gap-4 border-t border-line-soft pt-5"
    >
      {previous ? (
        <Link
          to="/learn/$courseSlug/$lessonId"
          params={{ courseSlug: course.slug, lessonId: previous.id }}
          className="flex min-h-11 flex-col text-ink no-underline hover:text-ink"
        >
          <span className="text-xs tracking-[0.12em] text-muted-foreground uppercase">Previous</span>
          <span className="inline-flex items-center gap-1 font-semibold hover:underline">
            <ChevronLeft className="size-4" aria-hidden="true" /> {previous.title}
          </span>
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link
          to="/learn/$courseSlug/$lessonId"
          params={{ courseSlug: course.slug, lessonId: next.id }}
          className="flex min-h-11 flex-col items-end text-right text-ink no-underline hover:text-ink"
        >
          <span className="text-xs tracking-[0.12em] text-muted-foreground uppercase">Next</span>
          <span className="inline-flex items-center gap-1 font-semibold hover:underline">
            {next.locked ? <Lock className="size-3.5 text-subtle" aria-label="Locked" /> : null}
            {next.title} <ChevronRight className="size-4" aria-hidden="true" />
          </span>
        </Link>
      ) : null}
    </nav>
  )
}
