import { useCallback, useRef, useState } from 'react'
import { updateCourseFn, type BuilderCourse } from '#/server/courses/functions'
import { patchCourse, type BuilderData, type BuilderUpdate } from './builder-data'
import { useSaveStatus } from './save-status'

type CourseFields = Partial<
  Pick<
    BuilderCourse,
    | 'title'
    | 'slug'
    | 'summary'
    | 'description'
    | 'outcomesTitle'
    | 'outcomesBody'
    | 'priceAmount'
    | 'includedInAllAccess'
  >
>

/** Fields the server derives, refreshed after every save. */
const DERIVED = ['previewUrl', 'priceLabel', 'updatedAt', 'thumbnailPath', 'thumbnailUrl'] as const

/**
 * Saves course fields optimistically: the cache updates at once, and a
 * refusal rolls it back and leaves a message in `errors[field]`.
 */
export function useCourseSave(data: BuilderData, update: BuilderUpdate) {
  const { attempt } = useSaveStatus()
  const [errors, setErrors] = useState<Record<string, string>>({})
  const courseRef = useRef(data.course)
  courseRef.current = data.course

  const save = useCallback(
    async (patch: CourseFields & { removeThumbnail?: boolean }): Promise<boolean> => {
      const { removeThumbnail, ...fields } = patch
      const keys = Object.keys(fields) as Array<keyof CourseFields>
      const before: CourseFields = {}
      for (const k of keys) (before as Record<string, unknown>)[k] = courseRef.current[k]
      update((d) => patchCourse(d, fields))
      const result = await attempt(
        updateCourseFn({ data: { courseId: courseRef.current.id, ...fields, removeThumbnail } }),
      )
      if (result?.ok) {
        const fresh: Partial<BuilderCourse> = {}
        for (const k of [...keys, ...DERIVED]) (fresh as Record<string, unknown>)[k] = result.course[k]
        update((d) => patchCourse(d, fresh))
        setErrors((e) => {
          const next = { ...e }
          for (const k of keys) delete next[k]
          return next
        })
        return true
      }
      update((d) => patchCourse(d, before))
      const field = result && !result.ok && result.field ? result.field : (keys[0] ?? 'form')
      setErrors((e) => ({ ...e, [field]: result && !result.ok ? result.error : 'Could not save. Try again.' }))
      return false
    },
    [attempt, update],
  )

  return { save, errors, setErrors }
}
