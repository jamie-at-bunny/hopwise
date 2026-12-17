import { createFileRoute } from '@tanstack/react-router'
import { BookOpen } from 'lucide-react'
import { CoursesTable } from '#/components/courses/courses-table'
import { NewCourseDialog } from '#/components/courses/new-course-dialog'
import { Card, EmptyState, PageHeader } from '#/components/ui'
import { fetchCourses } from '#/server/courses/functions'

export const Route = createFileRoute('/admin/courses/')({
  head: () => ({ meta: [{ title: 'Courses · Hopwise' }] }),
  loader: () => fetchCourses(),
  component: Page,
})

function Page() {
  const { courses } = Route.useLoaderData()

  return (
    <>
      <PageHeader title="Courses" actions={courses.length > 0 ? <NewCourseDialog /> : undefined} />
      {courses.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="size-5" />}
          title="No courses yet"
          description="Create a course, add modules and lessons, then publish it to your site."
          action={<NewCourseDialog />}
        />
      ) : (
        <Card aria-label="Courses">
          <CoursesTable courses={courses} />
        </Card>
      )}
    </>
  )
}
