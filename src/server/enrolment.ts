import { eq } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import { courses } from '#/db/schema'
import { logActivity } from './activity'
import { grantEntitlement } from './entitlements'

class EnrolmentError extends Error {
  constructor(
    public readonly code: 'not_found' | 'not_free',
    message: string,
  ) {
    super(message)
    this.name = 'EnrolmentError'
  }
}

export async function enrolFree(
  db: DbOrTx,
  args: { user: { id: string; name: string; email: string }; courseId: string },
): Promise<{ created: boolean }> {
  const [course] = await db.select().from(courses).where(eq(courses.id, args.courseId)).limit(1)
  if (course?.status !== 'published') {
    throw new EnrolmentError('not_found', 'Course not found')
  }
  if (course.priceAmount !== 0) {
    throw new EnrolmentError('not_free', 'This course is not free')
  }
  const entitlement = await grantEntitlement(db, {
    userId: args.user.id,
    scope: 'course',
    courseId: course.id,
    source: 'free',
  })
  if (entitlement.created) {
    await logActivity(db, {
      type: 'enrolment.free',
      title: `${args.user.name || args.user.email} enrolled in ${course.title}`,
      detail: 'Free course',
    })
  }
  return { created: entitlement.created }
}
