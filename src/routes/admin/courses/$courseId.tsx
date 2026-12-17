import { createFileRoute } from '@tanstack/react-router'
import { useCallback } from 'react'
import { z } from 'zod'
import { builderQuery } from '#/components/courses/builder-data'
import { CourseBuilder, type BuilderNavigate } from '#/components/courses/course-builder'

/** See `BuilderSearch`. Bad values are dropped rather than refused. */
const builderSearch = z.object({
  lesson: z.string().min(1).max(128).optional().catch(undefined),
  view: z.literal('details').optional().catch(undefined),
})

export const Route = createFileRoute('/admin/courses/$courseId')({
  staticData: { adminShell: false },
  validateSearch: builderSearch,
  loader: async ({ context, params }) => {
    const data = await context.queryClient.ensureQueryData(builderQuery(params.courseId))

    return { title: data.course.title }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title ?? 'Course builder'} · Hopwise` }],
  }),
  component: Page,
})

function Page() {
  const { courseId } = Route.useParams()
  const search = Route.useSearch()
  const nav = Route.useNavigate()
  const navigate = useCallback<BuilderNavigate>(
    (next, options) => {
      void nav({ search: next, replace: options?.replace })
    },
    [nav],
  )

  return <CourseBuilder courseId={courseId} search={search} navigate={navigate} />
}
