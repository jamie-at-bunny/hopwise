import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { db } from '#/db'
import { getSiteContext, requireSiteUser } from '#/server/session'
import { recordProgress, loadLesson, setLessonCompleted } from './lesson'
import { mediaSigner } from './media'
import { loadCoursePage, loadLibrary, loadStorefrontHome } from './pages'
import type { CoursePageData, LessonData, LibraryData, StorefrontHome } from './types'

const slug = z.string().trim().min(1).max(200)
const id = z.string().trim().min(1).max(200)

export const getStorefrontHome = createServerFn({ method: 'GET' }).handler(async (): Promise<StorefrontHome> => {
  const site = await getSiteContext()
  return loadStorefrontHome(db, site, mediaSigner)
})

export const getCoursePage = createServerFn({ method: 'GET' })
  .validator(z.object({ courseSlug: slug }))
  .handler(async ({ data }): Promise<CoursePageData> => {
    const site = await getSiteContext()
    const page = await loadCoursePage(db, site, data.courseSlug, mediaSigner)
    if (!page) throw notFound()
    return page
  })

export const getLibrary = createServerFn({ method: 'GET' }).handler(async (): Promise<LibraryData> => {
  const site = await requireSiteUser()
  return loadLibrary(db, site, mediaSigner)
})

export const getLesson = createServerFn({ method: 'GET' })
  .validator(z.object({ courseSlug: slug, lessonId: id }))
  .handler(async ({ data }): Promise<LessonData> => {
    const site = await getSiteContext()
    const lesson = await loadLesson(db, site, data, mediaSigner)
    if (!lesson) throw notFound()
    return lesson
  })

const seconds = z
  .number()
  .finite()
  .min(0)
  .max(60 * 60 * 24)

export const saveProgress = createServerFn({ method: 'POST' })
  .validator(z.object({ lessonId: id, positionSeconds: seconds, durationSeconds: seconds }))
  .handler(async ({ data }): Promise<{ completed: boolean }> => {
    const site = await requireSiteUser()
    const result = await recordProgress(db, site, data)
    if (!result) throw notFound()
    return result
  })

export const markLessonComplete = createServerFn({ method: 'POST' })
  .validator(z.object({ lessonId: id, completed: z.boolean() }))
  .handler(async ({ data }): Promise<{ completed: boolean }> => {
    const site = await requireSiteUser()
    const result = await setLessonCompleted(db, site, data)
    if (!result) throw notFound()
    return result
  })
