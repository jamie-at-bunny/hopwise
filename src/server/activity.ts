import type { DbOrTx } from '#/db'
import { activity, type Activity } from '#/db/schema'
import { createId } from '#/lib/id'

/**
 * Feeds "Recent activity" on the dashboard overview. `type` is a stable
 * machine key (`order.paid`, `order.refunded`, `subscription.created`,
 * `subscription.canceled`, `video.ready`, `enrolment.free`, `access.granted`,
 * ...); `title`/`detail` are the two display lines, e.g.
 * "Game feel that sticks bought" / "£39".
 */
interface ActivityInput {
  type: string
  title: string
  detail?: string | null
  createdAt?: Date
}

export async function logActivity(db: DbOrTx, input: ActivityInput): Promise<Activity> {
  const [row] = await db
    .insert(activity)
    .values({
      id: createId(),
      type: input.type,
      title: input.title,
      detail: input.detail ?? null,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    })
    .returning()
  return row!
}
