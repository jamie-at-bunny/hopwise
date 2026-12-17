import { createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activity, lessons, webhookEvents } from '#/db/schema'
import { StreamApiError, type StreamVideo } from '#/server/bunny/stream-api'
import type { StreamDeps } from '#/server/courses/deps'
import { toResult } from '#/server/courses/errors'
import { createLessonUpload, handleStreamWebhook, refreshLessonVideo, removeLessonVideo } from '#/server/courses/video'
import { createCourse, createLesson, createTestDb, type TestDb } from '../helpers/db'

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

const config = { libraryId: '133', apiKey: 'api-key', readOnlyApiKey: 'read-only-key' }

function video(overrides: Partial<StreamVideo> = {}): StreamVideo {
  return {
    guid: 'g',
    title: 't',
    length: 0,
    status: 0,
    encodeProgress: 0,
    availableResolutions: null,
    collectionId: null,
    thumbnailFileName: null,
    ...overrides,
  }
}

function signed(body: object, key = config.readOnlyApiKey) {
  const rawBody = JSON.stringify(body)
  const headers = new Headers({
    'x-bunnystream-signature-version': 'v1',
    'x-bunnystream-signature-algorithm': 'hmac-sha256',
    'x-bunnystream-signature': createHmac('sha256', key).update(rawBody).digest('hex'),
  })
  return { rawBody, headers }
}

let n = 0
const event = (videoGuid: string, status: number, extra: object = {}) => ({
  VideoLibraryId: 133,
  VideoGuid: videoGuid,
  Status: status,
  EventId: `evt-${++n}`,
  Timestamp: new Date().toISOString(),
  IsLiveStreamWebhook: false,
  ...extra,
})

async function lessonRow(id: string) {
  const [row] = await t.db.select().from(lessons).where(eq(lessons.id, id))
  return row!
}

describe('handleStreamWebhook', () => {
  it('401s a bad signature and 400s junk', async () => {
    const getVideo = vi.fn()
    const bad = signed(event('x', 3), 'wrong-key')
    expect((await handleStreamWebhook(t.db, bad, { config, getVideo })).status).toBe(401)
    const missing = { rawBody: '{}', headers: new Headers() }
    expect((await handleStreamWebhook(t.db, missing, { config, getVideo })).status).toBe(401)
    expect((await handleStreamWebhook(t.db, signed(event('x', 3)), { config: null, getVideo })).status).toBe(401)
    const junk = signed({ hello: 'world' })
    expect((await handleStreamWebhook(t.db, junk, { config, getVideo })).status).toBe(400)
  })

  it('maps processing then ready, fetches the length and logs activity once', async () => {
    const course = await createCourse(t.db)
    const lesson = await createLesson(t.db, course, {
      title: 'Tiles and tilemaps',
      videoId: 'vid-a',
      videoStatus: 'uploading',
    })
    const getVideo = vi.fn().mockResolvedValue(video({ guid: 'vid-a', length: 582, status: 4 }))

    let r = await handleStreamWebhook(t.db, signed(event('vid-a', 2)), { config, getVideo })
    expect(r).toEqual({ status: 200, body: { ok: true, result: 'processing' } })
    expect((await lessonRow(lesson.id)).videoStatus).toBe('processing')
    expect(getVideo).not.toHaveBeenCalled()

    r = await handleStreamWebhook(t.db, signed(event('vid-a', 4)), { config, getVideo })
    expect(r.body.result).toBe('ready')
    expect(await lessonRow(lesson.id)).toMatchObject({
      videoStatus: 'ready',
      durationSeconds: 582,
      encodeProgress: 100,
    })

    await handleStreamWebhook(t.db, signed(event('vid-a', 3)), { config, getVideo })
    const feed = await t.db.select().from(activity)
    expect(feed.map((a) => [a.type, a.title, a.detail])).toEqual([
      ['video.ready', '"Tiles and tilemaps" finished encoding', 'Bunny Stream'],
    ])
  })

  it('dedupes on EventId', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db), {
      videoId: 'vid-d',
      videoStatus: 'uploading',
      encodeProgress: 38,
    })
    const getVideo = vi.fn()
    const payload = signed(event('vid-d', 1))
    expect((await handleStreamWebhook(t.db, payload, { config, getVideo })).body.result).toBe('processing')
    expect((await handleStreamWebhook(t.db, payload, { config, getVideo })).body.result).toBe('duplicate')
    const id = `bunny_stream:${JSON.parse(payload.rawBody).EventId}`
    const [row] = await t.db.select().from(webhookEvents).where(eq(webhookEvents.id, id))
    expect(row).toMatchObject({ provider: 'bunny_stream', status: 'processed', account: '133', type: 'video.status.1' })
    expect(await lessonRow(lesson.id)).toMatchObject({ videoStatus: 'processing', encodeProgress: 0 })
  })

  it('never moves a ready video back to processing (out of order)', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db), { videoId: 'vid-o', videoStatus: 'processing' })
    const getVideo = vi.fn().mockResolvedValue(video({ length: 60, status: 4 }))
    await handleStreamWebhook(t.db, signed(event('vid-o', 3)), { config, getVideo })
    await handleStreamWebhook(t.db, signed(event('vid-o', 2)), { config, getVideo })
    await handleStreamWebhook(t.db, signed(event('vid-o', 1)), { config, getVideo })
    expect(await lessonRow(lesson.id)).toMatchObject({ videoStatus: 'ready', durationSeconds: 60 })
  })

  it('marks failures, ignores unknown videos, other libraries and informational statuses', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db), { videoId: 'vid-f', videoStatus: 'processing' })
    const getVideo = vi.fn()
    expect((await handleStreamWebhook(t.db, signed(event('vid-f', 5)), { config, getVideo })).body.result).toBe(
      'failed',
    )
    expect((await lessonRow(lesson.id)).videoStatus).toBe('failed')
    expect((await handleStreamWebhook(t.db, signed(event('nobody', 3)), { config, getVideo })).body.result).toBe(
      'unknown_video',
    )
    expect((await handleStreamWebhook(t.db, signed(event('vid-f', 9)), { config, getVideo })).body.result).toBe(
      'status_ignored',
    )
    const other = signed(event('vid-f', 3, { VideoLibraryId: 999 }))
    expect((await handleStreamWebhook(t.db, other, { config, getVideo })).body.result).toBe('other_library')
    expect(getVideo).not.toHaveBeenCalled()
  })
})

describe('createLessonUpload', () => {
  function deps(overrides: Partial<StreamDeps> = {}) {
    return {
      createVideo: vi.fn().mockResolvedValue({ guid: 'new-guid' }),
      getVideo: vi.fn(),
      deleteVideo: vi.fn().mockResolvedValue(undefined),
      sign: (videoId: string) => ({
        endpoint: 'https://video.bunnycdn.com/tusupload',
        libraryId: '133',
        videoId,
        expire: 1,
        signature: 's',
      }),
      ...overrides,
    }
  }

  it('creates the video, replaces the old one and signs TUS', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db), {
      title: 'Entities',
      videoId: 'old-guid',
      videoStatus: 'ready',
      durationSeconds: 99,
    })
    const d = deps()
    const upload = await createLessonUpload(t.db, { lessonId: lesson.id, filename: 'entities.mp4' }, d)
    expect(d.createVideo).toHaveBeenCalledWith({ title: 'Entities' })
    expect(d.deleteVideo).toHaveBeenCalledWith('old-guid')
    expect(upload.tus.videoId).toBe('new-guid')
    expect(upload.lesson).toMatchObject({
      videoId: 'new-guid',
      videoFilename: 'entities.mp4',
      videoStatus: 'uploading',
      encodeProgress: 0,
      durationSeconds: null,
    })
  })

  it('turns a Stream API failure into a clear message', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps({ createVideo: vi.fn().mockRejectedValue(new StreamApiError(401, 'Unauthorized')) })
    const r = await toResult(() => createLessonUpload(t.db, { lessonId: lesson.id, filename: 'x.mp4' }, d))
    err.mockRestore()
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Check the Stream library id and API key/) })
    expect((await lessonRow(lesson.id)).videoStatus).toBe('none')
  })
})

describe('refreshLessonVideo', () => {
  it('maps VideoModel statuses (not the webhook enum)', async () => {
    const course = await createCourse(t.db)
    const lesson = await createLesson(t.db, course, { videoId: 'vid-r', videoStatus: 'uploading' })
    const getVideo = vi.fn()

    getVideo.mockResolvedValueOnce(video({ status: 0 }))
    expect((await refreshLessonVideo(t.db, lesson.id, { getVideo })).videoStatus).toBe('uploading')
    getVideo.mockResolvedValueOnce(video({ status: 3, encodeProgress: 64 }))
    expect(await refreshLessonVideo(t.db, lesson.id, { getVideo })).toMatchObject({
      videoStatus: 'processing',
      encodeProgress: 64,
    })
    getVideo.mockResolvedValueOnce(video({ status: 4, encodeProgress: 100, length: 742 }))
    expect(await refreshLessonVideo(t.db, lesson.id, { getVideo })).toMatchObject({
      videoStatus: 'ready',
      durationSeconds: 742,
    })
    getVideo.mockResolvedValueOnce(video({ status: 3, encodeProgress: 70 }))
    expect((await refreshLessonVideo(t.db, lesson.id, { getVideo })).videoStatus).toBe('ready')

    const failing = await createLesson(t.db, course, { videoId: 'vid-x', videoStatus: 'processing' })
    getVideo.mockResolvedValueOnce(video({ status: 6 }))
    expect((await refreshLessonVideo(t.db, failing.id, { getVideo })).videoStatus).toBe('failed')

    // Bunny answers 404 for a wrong library or key too: report, never change the lesson.
    const gone = await createLesson(t.db, course, { videoId: 'vid-gone', videoStatus: 'processing' })
    getVideo.mockRejectedValueOnce(new StreamApiError(404, 'The requested video library was not found.'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await toResult(() => refreshLessonVideo(t.db, gone.id, { getVideo }))
    err.mockRestore()
    expect(r).toMatchObject({ ok: false, code: 'not_configured' })
    expect((await lessonRow(gone.id)).videoStatus).toBe('processing')
  })

  it('treats a transcoding video with a finished resolution as ready', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db), { videoId: 'vid-j', videoStatus: 'processing' })
    const getVideo = vi.fn().mockResolvedValue(video({ status: 3, availableResolutions: '360p,720p', length: 30 }))
    expect((await refreshLessonVideo(t.db, lesson.id, { getVideo })).videoStatus).toBe('ready')
  })
})

describe('removeLessonVideo', () => {
  it('clears the lesson video and deletes it from Stream', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db), {
      title: 'Entities',
      videoId: 'old-guid',
      videoFilename: 'entities.mp4',
      videoStatus: 'ready',
      durationSeconds: 99,
    })
    const deleteVideo = vi.fn().mockResolvedValue(undefined)
    const row = await removeLessonVideo(t.db, lesson.id, { deleteVideo })
    expect(deleteVideo).toHaveBeenCalledWith('old-guid')
    expect(row).toMatchObject({
      title: 'Entities',
      videoId: null,
      videoFilename: null,
      videoStatus: 'none',
      encodeProgress: 0,
      durationSeconds: null,
    })
    expect(await lessonRow(lesson.id)).toMatchObject({ videoId: null, videoStatus: 'none' })
  })

  it('still clears the lesson when Stream cannot delete the video', async () => {
    const lesson = await createLesson(t.db, await createCourse(t.db), { videoId: 'gone', videoStatus: 'processing' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deleteVideo = vi.fn().mockRejectedValue(new StreamApiError(404, 'Not found'))
    const row = await removeLessonVideo(t.db, lesson.id, { deleteVideo })
    warn.mockRestore()
    expect(row).toMatchObject({ videoId: null, videoStatus: 'none' })
  })
})
