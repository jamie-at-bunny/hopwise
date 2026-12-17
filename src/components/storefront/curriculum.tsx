import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Lock, PlayCircle } from 'lucide-react'
import { formatDuration, plural } from '#/lib/format'
import type { CurriculumLesson, CurriculumModule } from '#/server/storefront/types'

/** Every lesson links to its lesson page, which plays it or shows the locked state. */
export function CourseCurriculum({
  courseSlug,
  modules,
  access,
}: {
  courseSlug: string
  modules: CurriculumModule[]
  access: 'none' | 'preview-only' | 'entitled' | 'admin'
}) {
  if (modules.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-white px-5 py-4 text-muted-foreground">
        Lessons are on their way.
      </div>
    )
  }
  const unlocked = access === 'entitled' || access === 'admin'

  return (
    <div className="flex flex-col gap-3">
      {modules.map((m, i) => (
        <details key={m.id} open={i < 2} className="group overflow-hidden rounded-lg border border-line bg-white">
          <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 font-semibold group-open:border-b group-open:border-line-soft [&::-webkit-details-marker]:hidden">
            <span>
              {i + 1}. {m.title}
            </span>
            <span className="flex items-center gap-2 text-sm font-normal text-muted-foreground">
              <span className="group-open:hidden">{plural(m.lessons.length, 'lesson')}</span>
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
            </span>
          </summary>
          {m.lessons.length === 0 ? (
            <p className="m-0 px-5 py-3.5 text-muted-foreground">No lessons in this module yet.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {m.lessons.map((l) => (
                <li key={l.id} className="border-b border-line-soft last:border-b-0">
                  <Link
                    to="/learn/$courseSlug/$lessonId"
                    params={{ courseSlug, lessonId: l.id }}
                    className="flex min-h-12 items-center justify-between gap-3 px-5 py-3 text-ink no-underline hover:bg-surface-raised hover:text-ink"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      {unlocked && l.completed ? (
                        <Check className="size-4 shrink-0 text-success" aria-label="Completed" />
                      ) : null}
                      {l.locked ? (
                        <Lock className="size-4 shrink-0 text-subtle" aria-label="Locked" />
                      ) : !unlocked && l.isFreePreview ? (
                        <PlayCircle className="size-4 shrink-0 text-brand" aria-hidden="true" />
                      ) : null}
                      <span>{l.title}</span>
                    </span>
                    <LessonMeta lesson={l} showFree={!unlocked} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </details>
      ))}
    </div>
  )
}

function LessonMeta({ lesson, showFree }: { lesson: CurriculumLesson; showFree: boolean }) {
  const duration = lesson.durationSeconds ? formatDuration(lesson.durationSeconds) : null
  if (lesson.isFreePreview && showFree) {
    return <span className="shrink-0 text-sm font-semibold text-brand">Free{duration ? ` · ${duration}` : ''}</span>
  }

  return (
    <span className="shrink-0 text-sm text-muted-foreground">{duration ?? (lesson.ready ? '' : 'Coming soon')}</span>
  )
}
