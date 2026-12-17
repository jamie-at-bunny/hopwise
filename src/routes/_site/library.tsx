import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { BookOpen, Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { CourseThumb, ManageBillingButton, subscriptionStatusLine } from '#/components/storefront/parts'
import { ButtonLink } from '#/components/ui/button'
import { EmptyState } from '#/components/ui/empty-state'
import { ProgressBar } from '#/components/ui/progress-bar'
import { requireSignedIn, siteOf } from '#/lib/route-guards'
import { getLibrary } from '#/server/storefront/functions'
import type { LibraryCourse, LibraryData } from '#/server/storefront/types'

export const Route = createFileRoute('/_site/library')({
  validateSearch: z.object({
    /** Arriving from checkout. */
    welcome: z.coerce.string().optional(),
    /** Slug of the course just bought, when known. */
    course: z.string().optional(),
  }),
  beforeLoad: ({ context, location }) => requireSignedIn(context.site, location),
  loader: () => getLibrary(),
  head: ({ match }) => {
    const site = siteOf(match)

    return { meta: [{ title: site ? `My courses · ${site.school.name}` : 'My courses' }] }
  },
  component: LibraryPage,
})

function LibraryPage() {
  const library = Route.useLoaderData()
  const search = Route.useSearch()
  const { courses, continueWatching, subscription } = library

  return (
    <div className="mx-auto flex w-full max-w-site flex-col gap-8 px-6 pt-10 pb-16">
      {search.welcome ? <Welcome library={library} courseSlug={search.course} /> : null}

      {continueWatching?.resume ? <ContinueWatching course={continueWatching} /> : null}

      <section aria-labelledby="your-courses" className="flex flex-col gap-4">
        <h1 id="your-courses" className="m-0 text-2xl font-bold">
          {continueWatching ? 'Your courses' : 'My courses'}
        </h1>
        {courses.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="size-5" />}
            title="No courses yet"
            description="Courses you buy, enrol in or watch with All access will appear here."
            action={
              <ButtonLink to="/" activeOptions={{ exact: true }}>
                Browse the courses
              </ButtonLink>
            }
          />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-5">
            {courses.map((c) => (
              <LibraryCard key={c.id} course={c} />
            ))}
          </div>
        )}
      </section>

      {subscription ? (
        <section
          aria-labelledby="billing-heading"
          className="flex flex-wrap items-center justify-between gap-5 rounded-xl border border-line p-6"
        >
          <div className="flex flex-col gap-1.5">
            <h2 id="billing-heading" className="m-0 text-xl font-bold">
              {subscription.planName} · {subscription.priceLabel}
            </h2>
            <span className={subscription.pastDue ? 'font-medium text-warning' : 'text-muted-foreground'}>
              {subscriptionStatusLine(subscription)}
            </span>
          </div>
          <div className="flex flex-col items-start gap-2">
            <ManageBillingButton />
          </div>
        </section>
      ) : null}
    </div>
  )
}

/**
 * Shown after checkout. Access arrives with the Stripe webhook, so if the
 * course is not here yet we refresh for a short while.
 */
function Welcome({ library, courseSlug }: { library: LibraryData; courseSlug?: string }) {
  const router = useRouter()
  const course = courseSlug ? library.courses.find((c) => c.slug === courseSlug) : undefined
  const waiting = Boolean(courseSlug && !course)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!waiting || tries >= 10) return
    const timer = setTimeout(() => {
      void router.invalidate().then(() => setTries((n) => n + 1))
    }, 3000)
    return () => clearTimeout(timer)
  }, [waiting, tries, router])

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3.5 rounded-lg bg-success-tint px-5 py-4 text-success-strong"
    >
      <span className="flex items-center gap-3">
        <Check className="size-[22px] shrink-0 text-success" strokeWidth={2.2} aria-hidden="true" />
        <span>
          <strong>Payment confirmed.</strong>{' '}
          {course
            ? `${course.title} is in your library.`
            : waiting
              ? tries >= 10
                ? 'Your purchase is taking longer than usual to appear. Refresh this page in a minute.'
                : 'Your course is being added to your library. This takes a few seconds.'
              : 'Welcome aboard. Everything you have access to is below.'}
        </span>
      </span>
      <span className="text-sm">Signed in as {library.email}</span>
    </div>
  )
}

function minutesLeft(seconds: number | null): string | null {
  if (seconds === null || seconds <= 0) return null
  const m = Math.max(1, Math.round(seconds / 60))

  return `${m} ${m === 1 ? 'minute' : 'minutes'} left`
}

function ContinueWatching({ course }: { course: LibraryCourse }) {
  const resume = course.resume!
  const left = minutesLeft(resume.secondsLeft)

  return (
    <section
      aria-label="Continue watching"
      className="flex flex-wrap items-center gap-6 rounded-xl border border-line bg-surface p-6"
    >
      <Link
        to="/learn/$courseSlug/$lessonId"
        params={{ courseSlug: course.slug, lessonId: resume.lessonId }}
        tabIndex={-1}
        aria-hidden="true"
        className="relative block max-w-[420px] min-w-0 flex-[1_1_320px] overflow-hidden rounded-cta"
      >
        <CourseThumb title={course.title} url={course.thumbnailUrl} showTitle={false} />
        <span className="absolute inset-0 flex items-center justify-center bg-black/25">
          <svg width="44" height="44" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true">
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
      </Link>
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-2.5">
        <span className="text-sm text-muted-foreground">Continue watching · {course.title}</span>
        <h2 className="m-0 text-[30px] leading-tight font-bold">{resume.title}</h2>
        <span className="text-ink-soft">
          Lesson {resume.number} of {course.lessonCount}
          {left ? ` · ${left}` : ''}
        </span>
        <ButtonLink
          size="lg"
          className="self-start"
          to="/learn/$courseSlug/$lessonId"
          params={{ courseSlug: course.slug, lessonId: resume.lessonId }}
        >
          Resume
        </ButtonLink>
      </div>
    </section>
  )
}

function LibraryCard({ course }: { course: LibraryCourse }) {
  const status =
    course.state === 'completed'
      ? 'Completed'
      : course.state === 'not_started'
        ? 'Not started'
        : `${course.completedCount} of ${course.lessonCount} done`
  const action =
    course.state === 'completed' ? 'Watch again' : course.state === 'not_started' ? 'Start course' : 'Continue'
  const body = (
    <>
      <CourseThumb title={course.title} url={course.thumbnailUrl} />
      <span className="flex flex-col gap-2.5 p-4">
        {course.thumbnailUrl ? <span className="font-display text-lg font-bold">{course.title}</span> : null}
        <span className="flex justify-between gap-2 text-sm text-muted-foreground">
          <span>{status}</span>
          <span>{course.accessLabel}</span>
        </span>
        <ProgressBar value={course.percent} label={`${course.title} progress`} />
        <span className="font-semibold">{course.resume ? action : 'Lessons coming soon'}</span>
      </span>
    </>
  )
  const className =
    'flex flex-col overflow-hidden rounded-[16px] border border-line bg-white text-ink no-underline hover:border-line-strong hover:text-ink'

  return course.resume ? (
    <Link
      to="/learn/$courseSlug/$lessonId"
      params={{ courseSlug: course.slug, lessonId: course.resume.lessonId }}
      className={className}
    >
      {body}
    </Link>
  ) : (
    <Link to="/courses/$courseSlug" params={{ courseSlug: course.slug }} className={className}>
      {body}
    </Link>
  )
}
