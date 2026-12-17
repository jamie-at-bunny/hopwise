import { createFileRoute } from '@tanstack/react-router'
import { BookOpen } from 'lucide-react'
import { useCallback } from 'react'
import { AllAccessCard, CourseCardLink } from '#/components/storefront/parts'
import { storefrontHead } from '#/components/storefront/seo'
import { purchaseSearch, usePurchase, useResumeIntent, type PurchaseSearch } from '#/components/storefront/use-purchase'
import { EmptyState } from '#/components/ui/empty-state'
import { getStorefrontHome } from '#/server/storefront/functions'

export const Route = createFileRoute('/_site/')({
  validateSearch: purchaseSearch,
  loader: () => getStorefrontHome(),
  head: ({ loaderData }) =>
    loaderData
      ? storefrontHead({
          title: loaderData.school.tagline
            ? `${loaderData.school.name} · ${loaderData.school.tagline}`
            : loaderData.school.name,
          description: loaderData.school.description ?? loaderData.school.tagline,
          canonicalUrl: loaderData.canonicalUrl,
          siteName: loaderData.school.name,
        })
      : {},
  component: StorefrontHome,
})

function StorefrontHome() {
  const home = Route.useLoaderData()
  const search = Route.useSearch()
  const { site } = Route.useRouteContext()
  const purchase = usePurchase({ signedIn: Boolean(site.user) })
  const resolve = useCallback(
    (s: PurchaseSearch) =>
      s.intent === 'subscribe' && s.plan && home.plans.some((p) => p.id === s.plan)
        ? { kind: 'subscribe' as const, planId: s.plan }
        : null,
    [home.plans],
  )
  useResumeIntent(search, Boolean(site.user), resolve, purchase.run)
  const { school, courses, plans } = home
  const includedCount = courses.filter((c) => c.includedInAllAccess).length

  return (
    <>
      <section className="mx-auto flex w-full max-w-site flex-col gap-5 px-6 pt-16 pb-12">
        <h1 className="m-0 text-[40px] leading-[1.05] font-bold sm:text-[56px]">{school.name}</h1>
        {school.tagline ? (
          <p className="m-0 max-w-[640px] text-[19px] leading-normal text-ink-soft">{school.tagline}</p>
        ) : null}
        {school.description ? (
          <p className="m-0 max-w-[640px] leading-relaxed text-muted-foreground">{school.description}</p>
        ) : null}
      </section>

      <section aria-labelledby="courses-heading" className="mx-auto flex w-full max-w-site flex-col gap-5 px-6 pb-16">
        <h2 id="courses-heading" className="m-0 text-2xl font-bold">
          Courses
        </h2>
        {courses.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="size-5" />}
            title="No courses yet"
            description={`${school.name} has not published a course yet. Check back soon.`}
          />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-5">
            {courses.map((course) => (
              <CourseCardLink key={course.id} course={course} />
            ))}
          </div>
        )}
      </section>

      {plans.length > 0 && courses.length > 0 ? (
        <section id="all-access" aria-labelledby="all-access-heading" className="bg-surface">
          <div className="mx-auto flex w-full max-w-site flex-wrap items-center gap-12 px-6 py-16">
            <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3">
              <h2 id="all-access-heading" className="m-0 text-[32px] font-bold">
                Watch everything with All access
              </h2>
              <p className="m-0 max-w-[520px] leading-relaxed text-ink-soft">
                One subscription for{' '}
                {includedCount === courses.length ? 'every course' : `${includedCount} of these courses`} on{' '}
                {school.name}, or buy a course once and keep it.
              </p>
            </div>
            <AllAccessCard
              className="min-w-0 flex-[1_1_340px]"
              plans={plans}
              subscribed={home.subscribed}
              subscription={home.subscription}
              stripeReady={home.stripeReady}
              purchase={purchase}
            />
          </div>
        </section>
      ) : null}
    </>
  )
}
