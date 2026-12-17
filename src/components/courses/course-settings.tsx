import type { Ref } from 'react'
import { CourseStatusBadge } from '#/components/ui'
import { plural } from '#/lib/format'
import type { BuilderData, BuilderUpdate } from './builder-data'
import { DeleteCourseSection, DetailsSections } from './details-card'
import { EditorHeader } from './editor-section'
import { PricingSection } from './pricing-card'

export function CourseSettings({
  data,
  update,
  onBack,
  headingRef,
}: {
  data: BuilderData
  update: BuilderUpdate
  onBack: () => void
  headingRef?: Ref<HTMLHeadingElement>
}) {
  const { course } = data
  const lessons = data.modules.reduce((n, m) => n + m.lessons.length, 0)

  return (
    <article aria-labelledby="editor-heading" className="flex flex-col gap-6">
      <EditorHeader
        onBack={onBack}
        headingRef={headingRef}
        eyebrow="Course"
        title="Course details"
        meta={
          <>
            <CourseStatusBadge status={course.status} />
            <span className="text-[13px] text-muted-foreground">
              {course.priceLabel} · {plural(data.modules.length, 'module')} · {plural(lessons, 'lesson')}
            </span>
          </>
        }
      />
      <DetailsSections data={data} update={update} />
      <PricingSection data={data} update={update} />
      <DeleteCourseSection courseId={course.id} title={course.title} />
    </article>
  )
}
