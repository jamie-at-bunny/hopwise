import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { CourseCurriculum } from '#/components/storefront/curriculum'
import { DiscountCodeField, useDiscountPreview, type DiscountState } from '#/components/storefront/discount-code'
import { AllAccessCard, CourseThumb, courseTotals, type PurchaseControls } from '#/components/storefront/parts'
import { StreamPlayer, VideoFrame } from '#/components/storefront/player'
import { storefrontHead } from '#/components/storefront/seo'
import {
  intentKey,
  purchaseSearch,
  usePurchase,
  useResumeIntent,
  type PurchaseIntent,
  type PurchaseSearch,
} from '#/components/storefront/use-purchase'
import { Button, ButtonLink, buttonVariants } from '#/components/ui/button'
import { InlineError } from '#/components/ui/form'
import { Notice } from '#/components/ui/notice'
import { formatDuration, plural } from '#/lib/format'
import { getCoursePage } from '#/server/storefront/functions'
import type { CoursePageData } from '#/server/storefront/types'

export const Route = createFileRoute('/_site/courses/$courseSlug')({
  validateSearch: purchaseSearch,
  loader: ({ params }) => getCoursePage({ data: { courseSlug: params.courseSlug } }),
  head: ({ loaderData }) =>
    loaderData
      ? storefrontHead({
          title: `${loaderData.course.title} · ${loaderData.schoolName}`,
          description: loaderData.course.summary ?? loaderData.course.description,
          canonicalUrl: loaderData.canonicalUrl,
          siteName: loaderData.schoolName,
          image: loaderData.course.thumbnailUrl,
          type: 'product',
        })
      : {},
  component: CoursePage,
})

function CoursePage() {
  const page = Route.useLoaderData()
  const search = Route.useSearch()
  const { course, access } = page
  const navigate = useNavigate({ from: Route.fullPath })
  const hasAccess = access === 'entitled' || access === 'admin'
  const canBuy = !hasAccess && !course.isFree && page.stripeReady
  const discount = useDiscountPreview(search.code, canBuy ? { courseId: course.id } : null)
  // Only a code that works here goes to checkout; a bad one is shown, not sent.
  const purchase = usePurchase({ signedIn: page.signedIn, code: discount.applied?.code })
  const setCode = useCallback(
    (code: string | undefined) =>
      void navigate({ search: (prev) => ({ ...prev, code }), replace: true, resetScroll: false }),
    [navigate],
  )

  const resolve = useCallback(
    (s: PurchaseSearch): PurchaseIntent | null => {
      if (hasAccess) return null
      if (s.intent === 'buy' && !course.isFree && page.stripeReady) {
        return { kind: 'buy', courseId: course.id }
      }
      if (s.intent === 'enrol' && course.isFree) {
        return {
          kind: 'enrol',
          courseId: course.id,
          courseSlug: course.slug,
          lessonId: page.firstLessonId,
        }
      }
      if (s.intent === 'subscribe' && s.plan && page.plans.some((p) => p.id === s.plan)) {
        return { kind: 'subscribe', planId: s.plan }
      }
      return null
    },
    [hasAccess, course, page.stripeReady, page.firstLessonId, page.plans],
  )
  useResumeIntent(search, page.signedIn, resolve, purchase.run, !discount.checking)

  const showPricing = !hasAccess && !course.isFree && course.includedInAllAccess && page.plans.length > 0

  return (
    <>
      {course.status === 'draft' ? (
        <div className="mx-auto w-full max-w-site px-6 pt-6">
          <Notice tone="warning" title="Draft preview">
            Only you can see this page. Publish the course from your dashboard to put it on sale.
          </Notice>
        </div>
      ) : null}

      <section className="mx-auto flex w-full max-w-site flex-wrap items-center gap-12 px-6 py-12 sm:py-16">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-5">
          <span className="text-sm font-semibold tracking-[0.06em] text-brand uppercase">
            Course · {courseTotals(page.lessonCount, page.durationSeconds)}
          </span>
          <h1 className="m-0 text-[40px] leading-[1.05] font-bold sm:text-[56px]">{course.title}</h1>
          {course.summary ? (
            <p className="m-0 max-w-[520px] text-[19px] leading-[1.55] text-ink-soft">{course.summary}</p>
          ) : null}
          <HeroActions page={page} purchase={purchase} discount={discount} />
          {canBuy ? <DiscountCodeField state={discount} onChange={setCode} /> : null}
          <span className="text-sm text-muted-foreground">{noteLine(page)}</span>
        </div>
        <div className="min-w-0 flex-[1_1_480px]">
          <PreviewCard page={page} />
        </div>
      </section>

      <section className="bg-surface">
        <div className="mx-auto flex w-full max-w-site flex-wrap gap-12 px-6 py-16">
          {course.outcomesBody || course.description ? (
            <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-3">
              <h2 className="m-0 text-[32px] font-bold">
                {course.outcomesBody ? (course.outcomesTitle ?? "What you'll learn") : 'About this course'}
              </h2>
              <p className="m-0 leading-relaxed whitespace-pre-line text-ink-soft">
                {course.outcomesBody ?? course.description}
              </p>
            </div>
          ) : null}
          <div className="flex min-w-0 flex-[2_1_520px] flex-col gap-3">
            <h2 className="sr-only">Course contents</h2>
            <CourseCurriculum courseSlug={course.slug} modules={page.modules} access={access} />
          </div>
        </div>
      </section>

      {showPricing ? <TwoWaysIn page={page} purchase={purchase} /> : null}
    </>
  )
}

function noteLine(page: CoursePageData): string {
  const { course, access, preview, firstLessonId } = page
  if (access === 'admin') {
    return course.status === 'draft'
      ? 'Students cannot see this course until you publish it.'
      : 'You run this school, so every lesson is open to you.'
  }
  if (access === 'entitled') return 'You have access to every lesson. Progress is saved as you watch.'
  if (course.isFree) {
    return page.signedIn
      ? 'Free. Enrol to keep track of your progress.'
      : 'Free for everyone. Sign in to keep track of your progress.'
  }
  const previewNote = preview
    ? preview.lessonId === firstLessonId
      ? 'Watch the first lesson free.'
      : 'Watch a free preview lesson.'
    : ''

  return [page.stripeReady ? 'Lifetime access.' : 'This course is not on sale yet.', previewNote]
    .filter(Boolean)
    .join(' ')
}

function HeroActions({
  page,
  purchase,
  discount,
}: {
  page: CoursePageData
  purchase: PurchaseControls
  discount: DiscountState
}) {
  const { course, access } = page

  if (access === 'admin' || access === 'entitled') {
    const target = page.resumeLessonId ?? page.firstLessonId

    return (
      <div className="flex flex-wrap gap-3 pt-2">
        {target ? (
          <ButtonLink
            size="lg"
            to="/learn/$courseSlug/$lessonId"
            params={{ courseSlug: course.slug, lessonId: target }}
          >
            {access === 'admin' ? 'Watch the course' : 'Continue learning'}
          </ButtonLink>
        ) : (
          <Button size="lg" disabled>
            Lessons coming soon
          </Button>
        )}
        <ButtonLink size="lg" variant="secondary" to="/library">
          My courses
        </ButtonLink>
      </div>
    )
  }

  const primary: PurchaseIntent = course.isFree
    ? { kind: 'enrol', courseId: course.id, courseSlug: course.slug, lessonId: page.firstLessonId }
    : { kind: 'buy', courseId: course.id }
  const error = purchase.errorFor(primary)
  const offerAllAccess =
    page.stripeReady && !course.isFree && course.includedInAllAccess && page.plans.length > 0 && !page.subscribed

  return (
    <div className="flex flex-col gap-3 pt-2">
      <div className="flex flex-wrap gap-3">
        {!course.isFree && !page.stripeReady ? (
          <Button size="lg" disabled>
            Not on sale yet
          </Button>
        ) : (
          <Button
            size="lg"
            loading={purchase.pending === intentKey(primary)}
            disabled={purchase.pending !== null}
            onClick={() => void purchase.run(primary)}
          >
            {course.isFree ? 'Enrol for free' : `Buy for ${discount.applied?.priceLabel ?? course.priceLabel}`}
          </Button>
        )}
        {offerAllAccess ? (
          <a href="#pricing" className={buttonVariants({ size: 'lg', variant: 'secondary' })}>
            Or get All access
          </a>
        ) : null}
      </div>
      {error ? <InlineError>{error}</InlineError> : null}
    </div>
  )
}

function PreviewCard({ page }: { page: CoursePageData }) {
  const [playing, setPlaying] = useState(false)
  const { preview, course } = page

  if (!preview) {
    return (
      <div className="relative overflow-hidden rounded-[16px] bg-night">
        <CourseThumb title={course.title} url={course.thumbnailUrl} showTitle={false} />
        <div className="absolute inset-x-4 top-4 flex flex-col gap-1 sm:inset-x-6 sm:top-6 sm:gap-1.5">
          <span className="text-[13px] font-medium text-[#C9CBD0]">{plural(page.lessonCount, 'lesson')}</span>
          <span className="font-display text-[22px] font-semibold text-white">{course.title}</span>
        </div>
      </div>
    )
  }

  if (playing && preview.player.kind === 'embed') {
    return (
      <VideoFrame className="rounded-[16px]">
        <StreamPlayer src={preview.player.url} title={`Free preview: ${preview.title}`} autoplay />
      </VideoFrame>
    )
  }

  const playIcon = (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="#16181D" aria-hidden="true">
      <path d="M8 5v14l11-7z" />
    </svg>
  )
  const playClass =
    'relative z-10 flex size-14 items-center justify-center rounded-full border-0 bg-white transition-transform hover:scale-105 sm:size-[76px]'

  return (
    <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[16px] bg-night">
      <div className="absolute inset-x-4 top-4 flex flex-col gap-1 sm:inset-x-6 sm:top-6 sm:gap-1.5">
        <span className="text-[13px] font-medium text-[#C9CBD0]">Free preview</span>
        <span className="truncate font-display text-lg font-semibold text-white sm:text-[22px]">{preview.title}</span>
      </div>
      {preview.player.kind === 'embed' ? (
        <button
          type="button"
          aria-label={`Play free preview: ${preview.title}`}
          className={playClass}
          onClick={() => setPlaying(true)}
        >
          {playIcon}
        </button>
      ) : (
        <Link
          to="/learn/$courseSlug/$lessonId"
          params={{ courseSlug: course.slug, lessonId: preview.lessonId }}
          aria-label={`Watch free preview: ${preview.title}`}
          className={playClass}
        >
          {playIcon}
        </Link>
      )}
      {preview.durationSeconds ? (
        <span className="absolute right-5 bottom-4 text-[13px] text-[#C9CBD0]">
          {formatDuration(preview.durationSeconds)}
        </span>
      ) : null}
    </div>
  )
}

function TwoWaysIn({ page, purchase }: { page: CoursePageData; purchase: PurchaseControls }) {
  const { course } = page
  const buy: PurchaseIntent = { kind: 'buy', courseId: course.id }
  const error = purchase.errorFor(buy)
  const bullets = [
    page.lessonCount > 0 ? `All ${plural(page.lessonCount, 'lesson')}, yours to keep` : 'Every lesson, yours to keep',
    ...(page.hasAttachments ? ['Downloads that come with the lessons'] : []),
    'Progress saved across devices',
  ]

  return (
    <section
      id="pricing"
      aria-labelledby="pricing-heading"
      className="mx-auto flex w-full max-w-site scroll-mt-6 flex-col gap-8 px-6 py-[72px]"
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 id="pricing-heading" className="m-0 text-[36px] font-bold">
          Two ways in
        </h2>
        <p className="m-0 text-ink-soft">Buy this course once, or subscribe and watch everything.</p>
      </div>
      <div className="mx-auto grid w-full max-w-[860px] grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] gap-5">
        <div className="flex flex-col gap-4 rounded-xl border border-line p-7">
          <span className="font-semibold">This course</span>
          <span className="font-display text-[44px] leading-none font-bold">
            {course.priceLabel}
            <span className="font-sans text-base font-medium text-muted-foreground"> one-off</span>
          </span>
          <ul className="m-0 flex flex-col gap-2 pl-5 text-ink-soft">
            {bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <div className="mt-auto flex flex-col gap-2.5 pt-2">
            {page.stripeReady ? (
              <Button
                size="lg"
                variant="outline"
                block
                loading={purchase.pending === intentKey(buy)}
                disabled={purchase.pending !== null}
                onClick={() => void purchase.run(buy)}
              >
                Buy course
              </Button>
            ) : (
              <Button size="lg" variant="outline" block disabled>
                Not on sale yet
              </Button>
            )}
            {error ? <InlineError>{error}</InlineError> : null}
          </div>
        </div>
        <AllAccessCard
          plans={page.plans}
          subscribed={page.subscribed}
          subscription={null}
          stripeReady={page.stripeReady}
          purchase={purchase}
        />
      </div>
    </section>
  )
}
