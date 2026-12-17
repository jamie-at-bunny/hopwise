import { queryOptions, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { useCallback } from 'react'
import type { Attachment, Lesson } from '#/db/schema'
import type { BuilderModule } from '#/server/courses/courses'
import { fetchCourseBuilder, type BuilderCourse, type BuilderData } from '#/server/courses/functions'

export type { BuilderData, BuilderCourse, BuilderModule }
export type BuilderLesson = BuilderModule['lessons'][number]
export type BuilderUpdate = (fn: (d: BuilderData) => BuilderData) => void

/** The builder's single source of truth: one cache entry per course. */
export const builderQuery = (courseId: string) =>
  queryOptions({
    queryKey: ['course-builder', courseId],
    queryFn: () => fetchCourseBuilder({ data: { courseId } }),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  })

export function useBuilder(courseId: string) {
  const { data } = useSuspenseQuery(builderQuery(courseId))
  const queryClient = useQueryClient()
  const update = useCallback<BuilderUpdate>(
    (fn) => queryClient.setQueryData<BuilderData>(builderQuery(courseId).queryKey, (old) => (old ? fn(old) : old)),
    [queryClient, courseId],
  )
  return { data, update }
}

export function patchCourse(d: BuilderData, patch: Partial<BuilderCourse>): BuilderData {
  return { ...d, course: { ...d.course, ...patch } }
}

export function patchModule(d: BuilderData, moduleId: string, fn: (m: BuilderModule) => BuilderModule): BuilderData {
  return { ...d, modules: d.modules.map((m) => (m.id === moduleId ? fn(m) : m)) }
}

export function patchLesson(
  d: BuilderData,
  lessonId: string,
  patch: Partial<Lesson> | ((l: BuilderLesson) => BuilderLesson),
): BuilderData {
  return {
    ...d,
    modules: d.modules.map((m) =>
      m.lessons.some((l) => l.id === lessonId)
        ? {
            ...m,
            lessons: m.lessons.map((l) =>
              l.id === lessonId ? (typeof patch === 'function' ? patch(l) : { ...l, ...patch }) : l,
            ),
          }
        : m,
    ),
  }
}

/** Server lesson rows have no attachments; keep the cached ones. */
export function mergeLesson(d: BuilderData, lesson: Lesson): BuilderData {
  return patchLesson(d, lesson.id, (l) => ({ ...l, ...lesson, attachments: l.attachments }))
}

export function addAttachment(d: BuilderData, a: Attachment): BuilderData {
  return patchLesson(d, a.lessonId, (l) => ({ ...l, attachments: [...l.attachments, a] }))
}

export function findLesson(d: BuilderData, lessonId: string | null): BuilderLesson | null {
  if (!lessonId) return null
  for (const m of d.modules) {
    const l = m.lessons.find((x) => x.id === lessonId)
    if (l) return l
  }
  return null
}

/**
 * Mirrors the server's publish rule for an inline hint; the server still
 * decides (publishCourseFn).
 */
export function publishHint(d: BuilderData): string | null {
  const ready = d.modules.some((m) => m.lessons.some((l) => l.videoStatus === 'ready'))
  if (!ready) return 'Add at least one lesson with a ready video before publishing.'
  if (d.course.priceAmount > 0 && !d.school.paymentsReady) {
    return 'Set STRIPE_SECRET_KEY on the server before publishing a paid course, or make the course free.'
  }
  return null
}
