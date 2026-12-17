import { Link, createFileRoute, useLocation } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { Check, Download, Lock } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { BrandScope } from '#/components/shells/storefront-shell'
import { LessonContent } from '#/components/storefront/lesson-content'
import {
  LessonDescription,
  LessonHeading,
  LessonLayout,
  LessonPrevNext,
  LessonSidebar,
  LessonTopBar,
} from '#/components/storefront/lesson-layout'
import { planPrice } from '#/components/storefront/parts'
import { PlayerFrame } from '#/components/storefront/player'
import {
  intentKey,
  purchaseSearch,
  usePurchase,
  useResumeIntent,
  type PurchaseIntent,
  type PurchaseSearch,
} from '#/components/storefront/use-purchase'
import { Button, ButtonLink } from '#/components/ui/button'
import { InlineError } from '#/components/ui/form'
import { formatBytes } from '#/lib/format'
import { publicPathOf } from '#/lib/hosts'
import { siteOf } from '#/lib/route-guards'
import type { SiteContextData } from '#/server/guards'
import { getLesson, markLessonComplete, saveProgress } from '#/server/storefront/functions'
import type { LessonAllowed, LessonLocked } from '#/server/storefront/types'

export const Route = createFileRoute('/_site/learn/$courseSlug/$lessonId')({
  validateSearch: purchaseSearch,
  loader: ({ params }) => getLesson({ data: { courseSlug: params.courseSlug, lessonId: params.lessonId } }),
  head: ({ loaderData, match }) => {
    if (!loaderData) return {}

    return {
      meta: [
        {
          title: [loaderData.lesson.title, loaderData.course.title, siteOf(match)?.school.name]
            .filter(Boolean)
            .join(' · '),
        },
        ...(loaderData.lesson.description ? [{ name: 'description', content: loaderData.lesson.description }] : []),
      ],
    }
  },
  staticData: { storefrontShell: false },
  component: LessonRoute,
})

function LessonRoute() {
  const data = Route.useLoaderData()
  const { site } = Route.useRouteContext()

  // Keyed by lesson, so local progress state starts again from the loader.
  return (
    <BrandScope color={site.school.brandColor} className="flex min-h-page flex-col bg-white text-[15px] text-ink">
      {data.allowed ? (
        <WatchLesson key={data.lesson.id} data={data} site={site} />
      ) : (
        <LockedLesson key={data.lesson.id} data={data} site={site} />
      )}
    </BrandScope>
  )
}

function WatchLesson({ data, site }: { data: LessonAllowed; site: SiteContextData }) {
  const save = useServerFn(saveProgress)
  const mark = useServerFn(markLessonComplete)
  const signedIn = Boolean(site.user)
  const [completed, setCompleted] = useState(
    () => new Set(data.curriculum.flatMap((m) => m.lessons.filter((l) => l.completed).map((l) => l.id))),
  )
  const [ended, setEnded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isDone = completed.has(data.lesson.id)
  const lessonId = data.lesson.id

  const setDone = useCallback(
    (value: boolean) =>
      setCompleted((prev) => {
        const next = new Set(prev)
        if (value) next.add(lessonId)
        else next.delete(lessonId)
        return next
      }),
    [lessonId],
  )

  const onProgress = useCallback(
    (positionSeconds: number, durationSeconds: number) => {
      save({ data: { lessonId, positionSeconds, durationSeconds } })
        .then((r) => {
          if (r.completed) setDone(true)
        })
        .catch(() => undefined)
    },
    [save, lessonId, setDone],
  )

  const toggle = async (value: boolean) => {
    setSaving(true)
    setError(null)
    try {
      const r = await mark({ data: { lessonId, completed: value } })
      setDone(r.completed)
    } catch {
      setError('We could not save that. Try again.')
    } finally {
      setSaving(false)
    }
  }

  const onEnded = useCallback(() => {
    setEnded(true)
    if (!signedIn) return
    mark({ data: { lessonId, completed: true } })
      .then(() => setDone(true))
      .catch(() => undefined)
  }, [signedIn, mark, lessonId, setDone])

  const showProgress = data.reason === 'admin' || data.reason === 'entitled'
  const nextLink = data.next ? (
    <ButtonLink to="/learn/$courseSlug/$lessonId" params={{ courseSlug: data.course.slug, lessonId: data.next.id }}>
      Next lesson
    </ButtonLink>
  ) : null

  return (
    <>
      <LessonTopBar data={data} site={site} completedCount={completed.size} showProgress={showProgress} />
      <LessonLayout
        main={
          <>
            <PlayerFrame
              source={data.player}
              title={data.lesson.title}
              onProgress={signedIn ? onProgress : undefined}
              onEnded={onEnded}
            />
            {ended ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-success-tint px-5 py-4 text-success-strong"
              >
                <span className="flex items-center gap-2.5">
                  <Check className="size-5 text-success" aria-hidden="true" />
                  {data.next ? (
                    <span>
                      <strong>Lesson complete.</strong> Up next: {data.next.title}
                    </span>
                  ) : (
                    <span>
                      <strong>You finished the last lesson.</strong> Nice work.
                    </span>
                  )}
                </span>
                {nextLink ?? (
                  <ButtonLink variant="secondary" to="/courses/$courseSlug" params={{ courseSlug: data.course.slug }}>
                    Back to the course
                  </ButtonLink>
                )}
              </div>
            ) : null}

            <div className="flex flex-wrap items-start justify-between gap-4">
              <LessonHeading data={data} as="h1" />
              <div className="flex flex-col items-end gap-2">
                <div className="flex flex-wrap gap-2.5">
                  {signedIn ? (
                    <Button
                      variant="secondary"
                      loading={saving}
                      aria-pressed={isDone}
                      onClick={() => void toggle(!isDone)}
                    >
                      {isDone ? (
                        <>
                          <Check className="size-4 text-success" aria-hidden="true" /> Completed
                        </>
                      ) : (
                        'Mark complete'
                      )}
                    </Button>
                  ) : null}
                  {nextLink}
                </div>
                {error ? <InlineError>{error}</InlineError> : null}
              </div>
            </div>

            {data.reason === 'preview' && !signedIn ? (
              <p className="m-0 text-sm text-muted-foreground">
                This is a free preview.{' '}
                <Link
                  to="/sign-in"
                  search={{ redirect: `/learn/${data.course.slug}/${data.lesson.id}` }}
                  className="text-brand"
                >
                  Sign in
                </Link>{' '}
                to keep track of your progress.
              </p>
            ) : null}

            <LessonDescription text={data.lesson.description} />
            <LessonContent json={data.content} />

            {data.attachments.length > 0 ? (
              <section aria-labelledby="downloads" className="flex max-w-[720px] flex-col gap-2">
                <h2 id="downloads" className="m-0 font-sans text-[15px] font-semibold">
                  Downloads
                </h2>
                {data.attachments.map((a) => (
                  <a
                    key={a.id}
                    href={`/api/attachments/${a.id}`}
                    className="flex min-h-12 items-center justify-between gap-3 rounded-md border border-line px-3.5 text-ink no-underline hover:border-line-strong hover:text-ink"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Download className="size-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="truncate">{a.name}</span>
                    </span>
                    <span className="shrink-0 text-[13px] text-muted-foreground">{formatBytes(a.sizeBytes)}</span>
                  </a>
                ))}
              </section>
            ) : null}

            {data.lockedDownloads > 0 ? (
              <section aria-labelledby="downloads" className="flex max-w-[720px] flex-col gap-2">
                <h2 id="downloads" className="m-0 font-sans text-[15px] font-semibold">
                  Downloads
                </h2>
                <p className="m-0 flex min-h-12 items-center gap-2.5 rounded-md border border-line px-3.5 text-sm text-muted-foreground">
                  <Lock className="size-[18px] shrink-0" aria-hidden="true" />
                  <span>
                    {data.lockedDownloads === 1 ? 'A download comes' : `${data.lockedDownloads} downloads come`} with
                    this lesson when you{' '}
                    <Link to="/courses/$courseSlug" params={{ courseSlug: data.course.slug }} className="text-brand">
                      get the course
                    </Link>
                    .
                  </span>
                </p>
              </section>
            ) : null}

            <LessonPrevNext data={data} />
          </>
        }
        aside={
          <LessonSidebar
            courseSlug={data.course.slug}
            modules={data.curriculum}
            currentId={data.lesson.id}
            completed={completed}
            showFree={!showProgress}
          />
        }
      />
    </>
  )
}

function LockedLesson({ data, site }: { data: LessonLocked; site: SiteContextData }) {
  const search = Route.useSearch()
  const location = useLocation()
  const signedIn = Boolean(site.user)
  const purchase = usePurchase({ signedIn })
  const { course } = data
  const monthly = data.plans.find((p) => p.interval === 'month') ?? data.plans[0]
  const offerAllAccess = !course.isFree && course.includedInAllAccess && Boolean(monthly)

  const primary = useMemo<PurchaseIntent>(
    () =>
      course.isFree
        ? { kind: 'enrol', courseId: course.id, courseSlug: course.slug, lessonId: data.lesson.id }
        : { kind: 'buy', courseId: course.id },
    [course.isFree, course.id, course.slug, data.lesson.id],
  )
  const subscribe: PurchaseIntent | null = monthly ? { kind: 'subscribe', planId: monthly.id } : null

  const resolve = useCallback(
    (s: PurchaseSearch): PurchaseIntent | null => {
      if (s.intent === 'enrol' && course.isFree) return primary
      if (s.intent === 'buy' && !course.isFree && data.stripeReady) return primary
      if (s.intent === 'subscribe' && s.plan && data.plans.some((p) => p.id === s.plan)) {
        return { kind: 'subscribe', planId: s.plan }
      }
      return null
    },
    [primary, course.isFree, data.stripeReady, data.plans],
  )
  useResumeIntent(search, signedIn, resolve, purchase.run)

  const onSale = course.isFree || data.stripeReady
  const error = purchase.errorFor(primary) ?? (subscribe ? purchase.errorFor(subscribe) : null)
  const signInSearch = { redirect: publicPathOf(location) }

  let heading: string
  let body: string
  if (course.isFree) {
    heading = signedIn ? 'Enrol to keep watching' : 'Sign in to watch'
    body = 'This course is free. Enrol to watch every lesson and keep track of your progress.'
  } else if (!onSale) {
    heading = signedIn ? 'This lesson is part of the full course' : 'Sign in to watch'
    body = signedIn
      ? 'The course is not on sale yet. The free preview lessons are open to everyone.'
      : 'If you already have this course, sign in to keep watching.'
  } else {
    heading = 'Unlock the rest of this course'
    body = offerAllAccess
      ? 'Buy the course to keep it, or subscribe to watch every course.'
      : 'Buy the course to keep it and watch every lesson.'
  }

  return (
    <>
      <LessonTopBar data={data} site={site} completedCount={data.completedCount} showProgress={false} />
      <LessonLayout
        main={
          <>
            <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-night p-6 max-sm:aspect-auto max-sm:py-10">
              <div className="flex max-w-[460px] flex-col items-center gap-3.5 text-center text-white">
                <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-white/12">
                  <Lock className="size-[26px]" />
                </span>
                <h1 className="m-0 text-2xl font-bold sm:text-[28px]">{heading}</h1>
                <p className="m-0 leading-normal text-night-soft">{body}</p>
                <div className="flex flex-wrap justify-center gap-2.5 pt-1.5">
                  {!onSale ? (
                    signedIn ? (
                      <ButtonLink variant="secondary" to="/courses/$courseSlug" params={{ courseSlug: course.slug }}>
                        Back to the course
                      </ButtonLink>
                    ) : (
                      <ButtonLink to="/sign-in" search={signInSearch}>
                        Sign in to watch
                      </ButtonLink>
                    )
                  ) : (
                    <>
                      <Button
                        loading={purchase.pending === intentKey(primary)}
                        disabled={purchase.pending !== null}
                        onClick={() => void purchase.run(primary)}
                        className="min-h-12 rounded-cta px-[22px]"
                      >
                        {course.isFree ? 'Enrol for free' : `Buy for ${course.priceLabel}`}
                      </Button>
                      {offerAllAccess && subscribe && monthly ? (
                        <Button
                          variant="secondary"
                          loading={purchase.pending === intentKey(subscribe)}
                          disabled={purchase.pending !== null}
                          onClick={() => void purchase.run(subscribe)}
                          className="min-h-12 rounded-cta border-0 px-[22px]"
                        >
                          All access {planPrice(monthly).replace(' a ', '/')}
                        </Button>
                      ) : null}
                    </>
                  )}
                </div>
                {error ? (
                  <p role="alert" className="m-0 rounded-md bg-white px-3 py-2 text-sm font-medium text-danger">
                    {error}
                  </p>
                ) : null}
                {!signedIn && onSale ? (
                  <span className="text-sm text-night-soft">
                    Already {course.isFree ? 'enrolled' : 'bought it'}?{' '}
                    <Link to="/sign-in" search={signInSearch} className="text-white">
                      Sign in
                    </Link>
                  </span>
                ) : null}
              </div>
            </div>
            <LessonHeading data={data} as="h2" />
            <LessonDescription text={data.lesson.description} />
            <LessonPrevNext data={data} />
          </>
        }
        aside={
          <LessonSidebar
            courseSlug={course.slug}
            modules={data.curriculum}
            currentId={data.lesson.id}
            completed={new Set()}
            showFree
          />
        }
      />
    </>
  )
}
