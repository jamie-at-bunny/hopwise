import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { db } from '#/db'
import { UPLOAD_KINDS, type Attachment, type Course, type Lesson, type Module } from '#/db/schema'
import { features } from '#/lib/env'
import { imageUrl } from '../bunny/images'
import type { TusUploadParams } from '../bunny/stream'
import { requireAdmin } from '../session'
import { mediaSigner } from '../storefront/media'
import { invalidateSchoolCache, siteUrl } from '../school'
import {
  createCourse,
  deleteCourse,
  getCourseTree,
  listCourses,
  priceLabel,
  publishCourse,
  unpublishCourse,
  updateCourse,
  type BuilderModule,
  type CourseListItem,
  type UpdateCourseInput,
} from './courses'
import {
  addLesson,
  addModule,
  deleteLesson,
  deleteModule,
  getLesson,
  renameModule,
  reorderCurriculum,
  updateLesson,
  type ReorderInput,
  type UpdateLessonInput,
} from './curriculum'
import { defaultCleanupDeps, defaultStorageDeps, defaultStreamDeps } from './deps'
import { CoursesError, toResult, type Result } from './errors'
import { UPLOAD_ERRORS, confirmUpload, createUpload, deleteAttachment, type CreatedUpload } from './uploads'
import { createLessonUpload, refreshLessonVideo, removeLessonVideo } from './video'

/**
 * Each server function starts with requireAdmin(). Expected failures come
 * back as `{ ok: false, error, field? }`.
 */

const idInput = <K extends string>(key: K) => z.object({ [key]: z.string().min(1).max(64) } as Record<K, z.ZodString>)

export const fetchCourses = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{ courses: CourseListItem[] }> => {
    await requireAdmin()
    return { courses: await listCourses(db) }
  },
)

export const createCourseFn = createServerFn({ method: 'POST' })
  .validator((data: { title: string }) => data)
  .handler(async ({ data }): Promise<Result<{ course: Course }>> => {
    const { school } = await requireAdmin()
    return toResult(async () => ({ course: await createCourse(db, school, data) }))
  })

export interface BuilderCourse extends Course {
  thumbnailUrl: string | null
  priceLabel: string
  previewUrl: string
}

export interface BuilderData {
  course: BuilderCourse
  modules: BuilderModule[]
  school: {
    currency: string
    /** STRIPE_SECRET_KEY is set, so paid courses can be published. */
    paymentsReady: boolean
    storefrontUrl: string
  }
  features: { stream: boolean; storage: boolean }
}

export const fetchCourseBuilder = createServerFn({ method: 'GET' })
  .validator(idInput('courseId'))
  .handler(async ({ data }): Promise<BuilderData> => {
    const { school } = await requireAdmin()
    try {
      const tree = await getCourseTree(db, data.courseId)
      return {
        course: withExtras(tree.course),
        modules: tree.modules,
        school: {
          currency: school.currency,
          paymentsReady: features.stripe,
          storefrontUrl: siteUrl('/'),
        },
        features: { stream: features.stream, storage: features.storage },
      }
    } catch (error) {
      if (error instanceof CoursesError && error.code === 'not_found') throw notFound()
      throw error
    }
  })

function withExtras(course: Course): BuilderCourse {
  return {
    ...course,
    thumbnailUrl: imageUrl(course.thumbnailPath),
    priceLabel: priceLabel(course),
    previewUrl: siteUrl(`/courses/${course.slug}`),
  }
}

export const updateCourseFn = createServerFn({ method: 'POST' })
  .validator((data: UpdateCourseInput) => data)
  .handler(async ({ data }): Promise<Result<{ course: BuilderCourse }>> => {
    await requireAdmin()
    return toResult(async () => ({
      course: withExtras(await updateCourse(db, { paymentsReady: features.stripe }, data, defaultCleanupDeps())),
    }))
  })

export const publishCourseFn = createServerFn({ method: 'POST' })
  .validator(idInput('courseId'))
  .handler(async ({ data }): Promise<Result<{ course: BuilderCourse }>> => {
    await requireAdmin()
    return toResult(async () => ({
      course: withExtras(await publishCourse(db, { paymentsReady: features.stripe }, data.courseId)),
    }))
  })

export const unpublishCourseFn = createServerFn({ method: 'POST' })
  .validator(idInput('courseId'))
  .handler(async ({ data }): Promise<Result<{ course: BuilderCourse }>> => {
    await requireAdmin()
    return toResult(async () => ({
      course: withExtras(await unpublishCourse(db, data.courseId)),
    }))
  })

export const deleteCourseFn = createServerFn({ method: 'POST' })
  .validator(idInput('courseId'))
  .handler(async ({ data }): Promise<Result<{ id: string }>> => {
    await requireAdmin()
    return toResult(() => deleteCourse(db, data.courseId, defaultCleanupDeps()))
  })

export const addModuleFn = createServerFn({ method: 'POST' })
  .validator((data: { courseId: string; title?: string }) => data)
  .handler(async ({ data }): Promise<Result<{ module: Module }>> => {
    await requireAdmin()
    return toResult(async () => ({ module: await addModule(db, data) }))
  })

export const renameModuleFn = createServerFn({ method: 'POST' })
  .validator((data: { moduleId: string; title: string }) => data)
  .handler(async ({ data }): Promise<Result<{ module: Module }>> => {
    await requireAdmin()
    return toResult(async () => ({ module: await renameModule(db, data) }))
  })

export const deleteModuleFn = createServerFn({ method: 'POST' })
  .validator(idInput('moduleId'))
  .handler(async ({ data }): Promise<Result<{ id: string }>> => {
    await requireAdmin()
    return toResult(() => deleteModule(db, data.moduleId, defaultCleanupDeps()))
  })

export const addLessonFn = createServerFn({ method: 'POST' })
  .validator((data: { moduleId: string; title?: string }) => data)
  .handler(async ({ data }): Promise<Result<{ lesson: Lesson }>> => {
    await requireAdmin()
    return toResult(async () => ({ lesson: await addLesson(db, data) }))
  })

export const updateLessonFn = createServerFn({ method: 'POST' })
  .validator((data: UpdateLessonInput) => data)
  .handler(async ({ data }): Promise<Result<{ lesson: Lesson }>> => {
    await requireAdmin()
    return toResult(async () => ({ lesson: await updateLesson(db, data) }))
  })

export const deleteLessonFn = createServerFn({ method: 'POST' })
  .validator(idInput('lessonId'))
  .handler(async ({ data }): Promise<Result<{ id: string }>> => {
    await requireAdmin()
    return toResult(() => deleteLesson(db, data.lessonId, defaultCleanupDeps()))
  })

export const reorderCurriculumFn = createServerFn({ method: 'POST' })
  .validator((data: ReorderInput) => data)
  .handler(async ({ data }): Promise<Result> => {
    await requireAdmin()
    return toResult(() => reorderCurriculum(db, data))
  })

const STREAM_MISSING = 'Video uploads need Bunny Stream keys.'

export const createLessonUploadFn = createServerFn({ method: 'POST' })
  .validator((data: { lessonId: string; filename: string }) => data)
  .handler(async ({ data }): Promise<Result<{ lesson: Lesson; tus: TusUploadParams }>> => {
    await requireAdmin()
    return toResult(async () => {
      if (!features.stream) throw new CoursesError('not_configured', STREAM_MISSING)
      const upload = await createLessonUpload(db, data, defaultStreamDeps())
      return { lesson: upload.lesson, tus: upload.tus }
    })
  })

export const removeLessonVideoFn = createServerFn({ method: 'POST' })
  .validator(idInput('lessonId'))
  .handler(async ({ data }): Promise<Result<{ lesson: Lesson }>> => {
    await requireAdmin()
    return toResult(async () => ({
      lesson: await removeLessonVideo(db, data.lessonId, defaultCleanupDeps()),
    }))
  })

/** Polled by the builder while a lesson is uploading or processing. */
export const refreshLessonVideoFn = createServerFn({ method: 'POST' })
  .validator(idInput('lessonId'))
  .handler(async ({ data }): Promise<Result<{ lesson: Lesson }>> => {
    await requireAdmin()
    return toResult(async () => {
      if (!features.stream) throw new CoursesError('not_configured', STREAM_MISSING)
      return {
        lesson: await refreshLessonVideo(db, data.lessonId, defaultStreamDeps()),
      }
    })
  })

/**
 * A signed player URL so an admin can watch a ready lesson video in the
 * builder. `embedUrl` is null when playback is not set up on this server
 * (see mediaSigner) or the video is not ready; the builder then shows the
 * upload box alone. The URL is good for an hour, like the storefront's.
 */
export const fetchLessonPreviewFn = createServerFn({ method: 'GET' })
  .validator(idInput('lessonId'))
  .handler(async ({ data }): Promise<Result<{ embedUrl: string | null }>> => {
    await requireAdmin()
    return toResult(async () => {
      const lesson = await getLesson(db, data.lessonId)
      const ready = lesson.videoStatus === 'ready' && lesson.videoId
      return { embedUrl: ready ? mediaSigner.embedUrl(lesson.videoId!, 0) : null }
    })
  })

const createUploadInput = z.object({
  kind: z.enum(UPLOAD_KINDS),
  lessonId: z.string().min(1).max(64).nullish(),
  courseId: z.string().min(1).max(64).nullish(),
  filename: z.string().min(1).max(500),
  size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  contentType: z.string().max(200),
})

/**
 * Step 1 of an upload: checks the target and the declared file, and returns
 * a presigned PUT straight to Bunny Storage. See ./uploads.
 */
export const createUploadFn = createServerFn({ method: 'POST' })
  .validator(createUploadInput)
  .handler(async ({ data }): Promise<Result<CreatedUpload>> => {
    await requireAdmin()
    return toResult(async () => {
      if (!features.storage) throw new CoursesError('not_configured', UPLOAD_ERRORS.notConfigured)
      return createUpload(db, data, defaultStorageDeps)
    })
  })

export type ConfirmUploadResult =
  | { kind: 'attachment'; attachment: Attachment }
  | { kind: 'course-thumbnail' | 'logo'; path: string; url: string | null }

/** Step 2: checks what arrived in storage and attaches it. Safe to call twice. */
export const confirmUploadFn = createServerFn({ method: 'POST' })
  .validator(idInput('uploadId'))
  .handler(async ({ data }): Promise<Result<{ upload: ConfirmUploadResult }>> => {
    await requireAdmin()
    return toResult(async () => {
      if (!features.storage) throw new CoursesError('not_configured', UPLOAD_ERRORS.notConfigured)
      const result = await confirmUpload(db, data.uploadId, defaultStorageDeps)
      if (result.kind === 'attachment') return { upload: result }
      // The storefront reads the school (and its logo) through a short cache.
      if (result.kind === 'logo') invalidateSchoolCache()
      return { upload: { ...result, url: imageUrl(result.path) } }
    })
  })

export const deleteAttachmentFn = createServerFn({ method: 'POST' })
  .validator(idInput('attachmentId'))
  .handler(async ({ data }): Promise<Result<{ id: string }>> => {
    await requireAdmin()
    return toResult(() => deleteAttachment(db, data.attachmentId, features.storage ? defaultStorageDeps : {}))
  })
