import { createHash } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '#/db'
import { lessons, webhookEvents, type Lesson, type VideoStatus } from '#/db/schema'
import { logActivity } from '../activity'
import { StreamApiError, videoStatusFromModel, type StreamVideo } from '../bunny/stream-api'
import {
  signTusUpload,
  verifyStreamWebhook,
  videoStatusFromWebhook,
  type StreamConfig,
  type StreamWebhookPayload,
  type TusUploadParams,
} from '../bunny/stream'
import { parseInput } from './courses'
import { CoursesError } from './errors'
import { getLesson } from './curriculum'
import { cleanupBestEffort, type CleanupDeps, type StreamDeps } from './deps'

/**
 * Lesson video lifecycle: none -> uploading (TUS from the browser) ->
 * processing -> ready | failed. Updates arrive from the Stream webhook and
 * from polling (refreshLessonVideo); both go through applyVideoState, which
 * ignores stale video ids and never moves a ready video backwards.
 */

const RANK: Record<VideoStatus, number> = { none: 0, uploading: 1, processing: 2, failed: 2, ready: 3 }

interface VideoUpdate {
  videoId: string
  status: VideoStatus
  encodeProgress?: number
  durationSeconds?: number | null
}

async function applyVideoState(db: Db, lesson: Lesson, update: VideoUpdate): Promise<Lesson> {
  if (lesson.videoId !== update.videoId) return lesson
  const current = lesson.videoStatus
  // Out of order: a late "processing" (or poll) must not undo "ready", and
  // "uploading" must not undo "processing" for the same video.
  const status =
    current === 'ready' || (RANK[update.status] < RANK[current] && current !== 'failed') ? current : update.status

  const patch: Partial<typeof lessons.$inferInsert> = {}
  if (status !== current) patch.videoStatus = status
  if (status === 'ready') {
    if (lesson.encodeProgress !== 100) patch.encodeProgress = 100
  } else if (status === 'processing') {
    // Coming from "uploading", the stored number was upload progress.
    const raw = update.encodeProgress ?? (current === 'processing' ? lesson.encodeProgress : 0)
    const pct = Math.max(0, Math.min(100, Math.round(raw)))
    if (pct !== lesson.encodeProgress) patch.encodeProgress = pct
  }
  if (update.durationSeconds && update.durationSeconds > 0) {
    const secs = Math.round(update.durationSeconds)
    if (secs !== lesson.durationSeconds) patch.durationSeconds = secs
  }
  if (Object.keys(patch).length === 0) return lesson

  const [row] = await db
    .update(lessons)
    .set(patch)
    .where(and(eq(lessons.id, lesson.id), eq(lessons.videoId, update.videoId)))
    .returning()
  if (!row) return lesson
  if (current !== 'ready' && row.videoStatus === 'ready') {
    await logActivity(db, {
      type: 'video.ready',
      title: `"${lesson.title}" finished encoding`,
      detail: 'Bunny Stream',
    })
  }
  return row
}

const createUploadSchema = z.object({
  lessonId: z.string().min(1),
  filename: z.string().trim().min(1, 'Choose a file.').max(255, 'That file name is too long.'),
})

interface LessonUpload {
  lesson: Lesson
  tus: TusUploadParams
}

function streamFailure(error: unknown): unknown {
  if (!(error instanceof StreamApiError)) return error
  console.error('[stream]', error.message)
  if (error.status === 401 || error.status === 403 || error.status === 404) {
    return new CoursesError(
      'not_configured',
      'Bunny Stream rejected the request. Check the Stream library id and API key.',
    )
  }
  return new CoursesError('blocked', 'Bunny Stream did not respond. Try again in a moment.')
}

export async function createLessonUpload(
  db: Db,
  input: unknown,
  deps: StreamDeps & { sign?: (videoId: string) => TusUploadParams },
): Promise<LessonUpload> {
  const data = parseInput(createUploadSchema, input)
  const lesson = await getLesson(db, data.lessonId)
  let video: { guid: string }
  try {
    video = await deps.createVideo({ title: lesson.title })
  } catch (error) {
    throw streamFailure(error)
  }
  const row = await setLessonVideo(db, lesson.id, { id: video.guid, filename: data.filename })
  if (lesson.videoId && lesson.videoId !== video.guid) {
    await cleanupBestEffort({ deleteVideo: deps.deleteVideo }, { videoIds: [lesson.videoId] })
  }
  const sign = deps.sign ?? ((id: string) => signTusUpload(id))
  return { lesson: row, tus: sign(video.guid) }
}

/**
 * Points the lesson at a freshly created video, or at none. Either way the
 * previous video's progress and length no longer apply.
 */
async function setLessonVideo(
  db: Db,
  lessonId: string,
  video: { id: string; filename: string } | null,
): Promise<Lesson> {
  const [row] = await db
    .update(lessons)
    .set({
      videoId: video?.id ?? null,
      videoFilename: video?.filename ?? null,
      videoStatus: video ? 'uploading' : 'none',
      encodeProgress: 0,
      durationSeconds: null,
    })
    .where(eq(lessons.id, lessonId))
    .returning()
  return row!
}

/**
 * The Stream delete is best effort, like a replaced video. The lesson, its
 * text and its files stay.
 */
export async function removeLessonVideo(db: Db, lessonId: string, cleanup: CleanupDeps = {}): Promise<Lesson> {
  const lesson = await getLesson(db, lessonId)
  if (!lesson.videoId && lesson.videoStatus === 'none') return lesson
  const row = await setLessonVideo(db, lesson.id, null)
  await cleanupBestEffort(cleanup, { videoIds: [lesson.videoId] })
  return row
}

export async function refreshLessonVideo(
  db: Db,
  lessonId: string,
  deps: Pick<StreamDeps, 'getVideo'>,
): Promise<Lesson> {
  const lesson = await getLesson(db, lessonId)
  if (!lesson.videoId) return lesson
  let video: StreamVideo
  try {
    video = await deps.getVideo(lesson.videoId)
  } catch (error) {
    // Bunny also answers 404 for a wrong library id or key, so a failed
    // lookup never changes the lesson; it is reported instead.
    throw streamFailure(error)
  }
  const status = videoStatusFromModel(video)
  return applyVideoState(db, lesson, {
    videoId: lesson.videoId,
    status,
    encodeProgress: video.encodeProgress,
    durationSeconds: status === 'ready' ? video.length : undefined,
  })
}

export interface WebhookOutcome {
  status: number
  body: { ok: boolean; result: string }
}

const outcome = (status: number, result: string): WebhookOutcome => ({
  status,
  body: { ok: status < 300, result },
})

/**
 * `/api/bunny/stream-webhook`: verify the signature on the raw body, dedupe
 * on EventId through webhook_events, map the status and update the lesson
 * that owns the video. Unknown videos are ignored. A failed event is
 * retried by Bunny and processed again.
 */
export async function handleStreamWebhook(
  db: Db,
  input: { rawBody: string; headers: Headers },
  deps: { config: StreamConfig | null; getVideo: StreamDeps['getVideo'] },
): Promise<WebhookOutcome> {
  if (!verifyStreamWebhook(input.rawBody, input.headers, { config: deps.config })) {
    return outcome(401, 'invalid_signature')
  }
  let payload: StreamWebhookPayload
  try {
    payload = JSON.parse(input.rawBody) as StreamWebhookPayload
  } catch {
    return outcome(400, 'invalid_json')
  }
  if (typeof payload?.VideoGuid !== 'string' || typeof payload.Status !== 'number') {
    return outcome(400, 'invalid_payload')
  }

  const eventKey = payload.EventId || createHash('sha256').update(input.rawBody, 'utf8').digest('hex')
  const id = `bunny_stream:${eventKey}`
  const inserted = await db
    .insert(webhookEvents)
    .values({
      id,
      provider: 'bunny_stream',
      type: `video.status.${payload.Status}`,
      account: String(payload.VideoLibraryId ?? ''),
      payload: input.rawBody,
    })
    .onConflictDoNothing()
    .returning({ id: webhookEvents.id })
  if (inserted.length === 0) {
    const [existing] = await db
      .select({ status: webhookEvents.status })
      .from(webhookEvents)
      .where(eq(webhookEvents.id, id))
      .limit(1)
    if (existing?.status !== 'failed') return outcome(200, 'duplicate')
    await db.update(webhookEvents).set({ status: 'received', error: null }).where(eq(webhookEvents.id, id))
  }

  const finish = async (status: 'processed' | 'ignored', result: string) => {
    await db.update(webhookEvents).set({ status, processedAt: new Date() }).where(eq(webhookEvents.id, id))
    return outcome(200, result)
  }

  try {
    if (payload.IsLiveStreamWebhook) return await finish('ignored', 'live_stream')
    if (deps.config && String(payload.VideoLibraryId) !== String(deps.config.libraryId)) {
      return await finish('ignored', 'other_library')
    }
    const status = videoStatusFromWebhook(payload.Status)
    if (!status) return await finish('ignored', 'status_ignored')
    const [lesson] = await db.select().from(lessons).where(eq(lessons.videoId, payload.VideoGuid)).limit(1)
    if (!lesson) return await finish('ignored', 'unknown_video')

    let durationSeconds: number | undefined
    if (status === 'ready') {
      try {
        durationSeconds = (await deps.getVideo(payload.VideoGuid)).length
      } catch (error) {
        // Still ready; polling fills the duration in later.
        console.warn('[stream-webhook] could not fetch video length:', error)
      }
    }
    await applyVideoState(db, lesson, { videoId: payload.VideoGuid, status, durationSeconds })
    return await finish('processed', status)
  } catch (error) {
    await db
      .update(webhookEvents)
      .set({ status: 'failed', error: String(error).slice(0, 1000) })
      .where(eq(webhookEvents.id, id))
    return outcome(500, 'failed')
  }
}
