import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { attachments, courses, lessons, rateLimitCounters, uploads } from '#/db/schema'
import type { StorageDeps } from '#/server/courses/deps'
import { toResult } from '#/server/courses/errors'
import {
  ATTACHMENT_MAX_BYTES,
  IMAGE_MAX_BYTES,
  STALE_UPLOAD_MS,
  UPLOAD_CREATE_LIMIT,
  UPLOAD_ERRORS,
  confirmUpload,
  createUpload,
  deleteAttachment,
  safeFileName,
  type CreateUploadInput,
} from '#/server/courses/uploads'
import { createCourse, createLesson, createTestDb, type TestDb } from '../helpers/db'

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>')

/**
 * An in-memory Bunny Storage. `put` plays the browser's presigned PUT; the
 * other methods are what the server calls.
 */
function fakeS3() {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>()
  const presigned: Array<{ key: string; contentType: string; expiresIn: number }> = []
  const calls: string[] = []
  const deps: StorageDeps & { failDeletes?: boolean } = {
    presignPut: (input) => {
      presigned.push(input)
      return `https://de-s3.storage.bunnycdn.com/zone/${input.key}?X-Amz-Signature=fake`
    },
    headObject: async (key) => {
      calls.push(`HEAD ${key}`)
      const o = objects.get(key)
      return o ? { size: o.bytes.length, contentType: o.contentType, etag: null } : null
    },
    getObjectRange: async (key, start, end) => {
      calls.push(`GET ${key} ${start}-${end}`)
      return objects.get(key)?.bytes.slice(start, end + 1) ?? null
    },
    copyObject: async (from, to) => {
      calls.push(`COPY ${from} ${to}`)
      const o = objects.get(from)
      if (!o) throw new Error('NoSuchKey')
      objects.set(to, { ...o })
    },
    deleteFile: async (key) => {
      calls.push(`DELETE ${key}`)
      if (deps.failDeletes) throw new Error('storage down')
      objects.delete(key)
    },
  }
  return {
    deps,
    objects,
    presigned,
    calls,
    /** The browser's PUT to the presigned URL of the last created upload. */
    put(key: string, bytes: Uint8Array) {
      const p = presigned.find((x) => x.key === key)
      objects.set(key, { bytes, contentType: p?.contentType ?? 'binary/octet-stream' })
    },
  }
}

async function uploadRow(id: string) {
  const [row] = await t.db.select().from(uploads).where(eq(uploads.id, id))
  return row!
}

async function setup() {
  const course = await createCourse(t.db)
  const lesson = await createLesson(t.db, course)
  return { course, lesson }
}

const attachmentInput = (lessonId: string, over: Partial<CreateUploadInput> = {}): CreateUploadInput => ({
  kind: 'attachment',
  lessonId,
  filename: 'notes.pdf',
  size: 4,
  contentType: 'application/pdf',
  ...over,
})

describe('validation helpers', () => {
  it('makes safe file names', () => {
    expect(safeFileName('level-one.json')).toBe('level-one.json')
    expect(safeFileName('My Notes (final).PDF')).toBe('My-Notes-final.PDF')
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('Ünïcode café.txt')).toBe('Unicode-cafe.txt')
    expect(safeFileName('???')).toBe('file')
    expect(safeFileName(`${'a'.repeat(300)}.zip`)).toHaveLength(100)
  })
})

describe('createUpload', () => {
  it('records a pending attachment upload with server-chosen keys and a presigned PUT', async () => {
    const { lesson } = await setup()
    const s3 = fakeS3()
    const created = await createUpload(
      t.db,
      attachmentInput(lesson.id, { filename: 'level one.yaml', contentType: 'text/yaml', size: 1234 }),
      s3.deps,
    )
    expect(created).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' } })
    const row = await uploadRow(created.uploadId)
    expect(row).toMatchObject({
      kind: 'attachment',
      lessonId: lesson.id,
      status: 'pending',
      declaredSize: 1234,
      filename: 'level one.yaml',
      contentType: 'application/octet-stream',
      uploadKey: `uploads/${created.uploadId}`,
      storagePath: `lessons/${lesson.id}/${created.uploadId}-level-one.yaml`,
    })
    expect(s3.presigned).toEqual([{ key: row.uploadKey, contentType: 'application/octet-stream', expiresIn: 600 }])
    expect(created.url).toContain(row.uploadKey)
    expect(Date.parse(created.expiresAt) - Date.now()).toBeGreaterThan(590_000)
  })

  it('renames active-content attachments to .bin and keeps safe types', async () => {
    const { lesson } = await setup()
    const s3 = fakeS3()
    const html = await createUpload(
      t.db,
      attachmentInput(lesson.id, { filename: 'page.html', contentType: 'text/html' }),
      s3.deps,
    )
    const htmlRow = await uploadRow(html.uploadId)
    expect(htmlRow.storagePath.endsWith('-page-html.bin')).toBe(true)
    expect(htmlRow.contentType).toBe('application/octet-stream')
    const pdf = await createUpload(t.db, attachmentInput(lesson.id), s3.deps)
    expect(pdf.headers).toEqual({ 'Content-Type': 'application/pdf' })
  })

  it('picks image keys and types on the server', async () => {
    const { course } = await setup()
    const s3 = fakeS3()
    const thumb = await createUpload(
      t.db,
      { kind: 'course-thumbnail', courseId: course.id, filename: 'My Cover.JPEG', size: 10, contentType: 'image/jpeg' },
      s3.deps,
    )
    const thumbRow = await uploadRow(thumb.uploadId)
    expect(thumbRow.storagePath).toBe(`images/courses/${course.id}/${thumb.uploadId}-My-Cover.jpg`)
    expect(thumb.headers).toEqual({ 'Content-Type': 'image/jpeg' })
    const logo = await createUpload(
      t.db,
      { kind: 'logo', filename: 'logo.png', size: 10, contentType: 'image/png' },
      s3.deps,
    )
    expect((await uploadRow(logo.uploadId)).storagePath).toBe(`images/logo/${logo.uploadId}-logo.png`)
  })

  it('enforces the limit for each kind, empty files and image types', async () => {
    const { course, lesson } = await setup()
    const s3 = fakeS3()
    const image = (over: Partial<CreateUploadInput>) =>
      ({
        kind: 'course-thumbnail',
        courseId: course.id,
        filename: 'a.png',
        size: 10,
        contentType: 'image/png',
        ...over,
      }) as CreateUploadInput
    const cases: CreateUploadInput[] = [
      attachmentInput(lesson.id, { size: ATTACHMENT_MAX_BYTES + 1 }),
      attachmentInput(lesson.id, { size: 0 }),
      image({ size: IMAGE_MAX_BYTES + 1 }),
      { kind: 'logo', filename: 'logo.png', size: IMAGE_MAX_BYTES + 1, contentType: 'image/png' },
      image({ filename: 'a.svg', contentType: 'image/svg+xml' }),
      image({ filename: 'a.png', contentType: 'image/svg+xml' }),
      image({ filename: 'a.gif', contentType: 'image/gif' }),
      image({ size: -1 }),
      { kind: 'banner' as never, filename: 'a.png', size: 1, contentType: 'image/png' },
    ]
    const results = await Promise.all(cases.map((c) => toResult(() => createUpload(t.db, c, s3.deps))))
    expect(results.map((r) => (r.ok ? 'ok' : r.error))).toEqual([
      UPLOAD_ERRORS.attachmentTooLarge,
      UPLOAD_ERRORS.empty,
      UPLOAD_ERRORS.imageTooLarge,
      UPLOAD_ERRORS.imageTooLarge,
      UPLOAD_ERRORS.imageType,
      UPLOAD_ERRORS.imageType,
      UPLOAD_ERRORS.imageType,
      'Choose a file to upload.',
      'Unknown upload kind.',
    ])
    // At the limit is fine.
    expect(
      (await toResult(() => createUpload(t.db, attachmentInput(lesson.id, { size: ATTACHMENT_MAX_BYTES }), s3.deps)))
        .ok,
    ).toBe(true)
    expect((await toResult(() => createUpload(t.db, image({ size: IMAGE_MAX_BYTES }), s3.deps))).ok).toBe(true)
    expect(s3.presigned).toHaveLength(2)
  })

  it('is rate limited', async () => {
    const { lesson } = await setup()
    const s3 = fakeS3()
    await t.db
      .insert(rateLimitCounters)
      .values({ key: 'uploads', count: UPLOAD_CREATE_LIMIT.max - 1, windowStart: new Date() })
    expect((await toResult(() => createUpload(t.db, attachmentInput(lesson.id), s3.deps))).ok).toBe(true)
    expect(await toResult(() => createUpload(t.db, attachmentInput(lesson.id), s3.deps))).toMatchObject({
      ok: false,
      code: 'blocked',
      error: UPLOAD_ERRORS.rateLimited,
    })
  })
})

describe('confirmUpload', () => {
  async function started(input: CreateUploadInput, s3 = fakeS3()) {
    const created = await createUpload(t.db, input, s3.deps)
    const row = await uploadRow(created.uploadId)
    return { s3, created, row }
  }

  it('attaches a file: size from storage, staging object moved to the final key', async () => {
    const { lesson } = await setup()
    const { s3, created, row } = await started(attachmentInput(lesson.id, { size: 4 }))
    s3.put(row.uploadKey, new Uint8Array([1, 2, 3, 4]))
    const result = await confirmUpload(t.db, created.uploadId, s3.deps)
    expect(result).toMatchObject({
      kind: 'attachment',
      attachment: {
        id: created.uploadId,
        lessonId: lesson.id,
        name: 'notes.pdf',
        sizeBytes: 4,
        storagePath: row.storagePath,
      },
    })
    expect(s3.objects.has(row.uploadKey)).toBe(false)
    expect(s3.objects.get(row.storagePath)?.bytes).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(await uploadRow(created.uploadId)).toMatchObject({ status: 'confirmed', sizeBytes: 4 })

    // Confirming twice returns the same attachment and touches nothing.
    const before = s3.calls.length
    expect(await confirmUpload(t.db, created.uploadId, s3.deps)).toEqual(result)
    expect(s3.calls.length).toBe(before)
    expect(await t.db.select().from(attachments).where(eq(attachments.lessonId, lesson.id))).toHaveLength(1)

    // Replaying the presigned PUT afterwards cannot change what is served.
    s3.put(row.uploadKey, HTML)
    expect(s3.objects.get(row.storagePath)?.bytes).toEqual(new Uint8Array([1, 2, 3, 4]))
  })

  async function expectRejected(s3: ReturnType<typeof fakeS3>, uploadId: string, message: string) {
    const row = await uploadRow(uploadId)
    expect(await toResult(() => confirmUpload(t.db, uploadId, s3.deps))).toMatchObject({
      ok: false,
      code: 'invalid',
      error: message,
      field: 'file',
    })
    expect(await uploadRow(uploadId)).toMatchObject({ status: 'rejected', error: message })
    expect(s3.objects.has(row.uploadKey)).toBe(false)
    expect(s3.objects.has(row.storagePath)).toBe(false)
    // A rejected upload stays rejected.
    expect(await toResult(() => confirmUpload(t.db, uploadId, s3.deps))).toMatchObject({ ok: false, error: message })
  }

  it('rejects a file that never arrived', async () => {
    const { lesson } = await setup()
    const { s3, created } = await started(attachmentInput(lesson.id))
    await expectRejected(s3, created.uploadId, UPLOAD_ERRORS.missing)
  })

  it('rejects and deletes a file whose size differs from the declared one', async () => {
    const { lesson } = await setup()
    const { s3, created, row } = await started(attachmentInput(lesson.id, { size: 4 }))
    s3.put(row.uploadKey, new Uint8Array(5))
    await expectRejected(s3, created.uploadId, UPLOAD_ERRORS.mismatch)
    expect(await t.db.select().from(attachments).where(eq(attachments.lessonId, lesson.id))).toEqual([])
  })

  it('rejects and deletes a file over the limit, whatever was declared', async () => {
    const { s3, created, row } = await started({ kind: 'logo', filename: 'a.png', size: 10, contentType: 'image/png' })
    // Content-Length is not signed, so a client can send more than it declared.
    s3.put(row.uploadKey, new Uint8Array(IMAGE_MAX_BYTES + 1))
    await expectRejected(s3, created.uploadId, UPLOAD_ERRORS.imageTooLarge)
  })

  it('rejects images that are really SVG or HTML, or another image type', async () => {
    const { course } = await setup()
    for (const bytes of [SVG, HTML, JPEG]) {
      const { s3, created, row } = await started({
        kind: 'course-thumbnail',
        courseId: course.id,
        filename: 'cover.png',
        size: bytes.length,
        contentType: 'image/png',
      })
      s3.put(row.uploadKey, bytes)
      await expectRejected(s3, created.uploadId, UPLOAD_ERRORS.notImage)
    }
    const [row] = await t.db.select().from(courses).where(eq(courses.id, course.id))
    expect(row?.thumbnailPath).toBeNull()
  })

  it('sets a course thumbnail and deletes the one it replaces', async () => {
    const course = await createCourse(t.db, { thumbnailPath: `images/old.png` })
    const { s3, created, row } = await started({
      kind: 'course-thumbnail',
      courseId: course.id,
      filename: 'cover.png',
      size: PNG.length,
      contentType: 'image/png',
    })
    s3.put(row.uploadKey, PNG)
    expect(await confirmUpload(t.db, created.uploadId, s3.deps)).toEqual({
      kind: 'course-thumbnail',
      path: row.storagePath,
    })
    const [saved] = await t.db.select().from(courses).where(eq(courses.id, course.id))
    expect(saved?.thumbnailPath).toBe(row.storagePath)
    expect(s3.calls).toContain('DELETE images/old.png')
    expect(s3.calls).toContain(`GET ${row.storagePath} 0-63`)
    const deletes = s3.calls.filter((c) => c.startsWith('DELETE')).length
    await confirmUpload(t.db, created.uploadId, s3.deps)
    expect(s3.calls.filter((c) => c.startsWith('DELETE')).length).toBe(deletes)
  })

  it('rejects when the lesson was deleted meanwhile', async () => {
    const { course } = await setup()
    const lesson = await createLesson(t.db, course)
    const { s3, created, row } = await started(attachmentInput(lesson.id, { size: 2 }))
    s3.put(row.uploadKey, new Uint8Array(2))
    await t.db.delete(lessons).where(eq(lessons.id, lesson.id))
    await expectRejected(s3, created.uploadId, 'That lesson no longer exists.')
  })

  it('lets one confirm at a time check an upload', async () => {
    const { lesson } = await setup()
    const { s3, created, row } = await started(attachmentInput(lesson.id, { size: 2 }))
    s3.put(row.uploadKey, new Uint8Array(2))
    await t.db.update(uploads).set({ checkingAt: new Date() }).where(eq(uploads.id, created.uploadId))
    expect(await toResult(() => confirmUpload(t.db, created.uploadId, s3.deps))).toMatchObject({
      ok: false,
      error: UPLOAD_ERRORS.checking,
    })
    // A stale lease (a confirm that crashed) is taken over.
    await t.db
      .update(uploads)
      .set({ checkingAt: new Date(Date.now() - 5 * 60_000) })
      .where(eq(uploads.id, created.uploadId))
    expect((await confirmUpload(t.db, created.uploadId, s3.deps)).kind).toBe('attachment')
  })

  it('leaves the upload pending when storage fails, so it can be retried', async () => {
    const { lesson } = await setup()
    const { s3, created, row } = await started(attachmentInput(lesson.id, { size: 2 }))
    s3.put(row.uploadKey, new Uint8Array(2))
    const broken = { ...s3.deps, copyObject: async () => Promise.reject(new Error('503')) }
    await expect(confirmUpload(t.db, created.uploadId, broken)).rejects.toThrow('503')
    expect(await uploadRow(created.uploadId)).toMatchObject({ status: 'pending', checkingAt: null })
    expect((await confirmUpload(t.db, created.uploadId, s3.deps)).kind).toBe('attachment')
  })
})

describe('stale uploads', () => {
  it('are deleted, objects first, when the next upload is created', async () => {
    const { lesson } = await setup()
    const s3 = fakeS3()
    const old = new Date(Date.now() - STALE_UPLOAD_MS - 60_000)
    const pending = await createUpload(t.db, attachmentInput(lesson.id, { size: 2 }), s3.deps, old)
    const pendingRow = await uploadRow(pending.uploadId)
    s3.put(pendingRow.uploadKey, new Uint8Array(2))
    const done = await createUpload(t.db, attachmentInput(lesson.id, { size: 2 }), s3.deps, old)
    const doneRow = await uploadRow(done.uploadId)
    s3.put(doneRow.uploadKey, new Uint8Array(2))
    await confirmUpload(t.db, done.uploadId, s3.deps)

    s3.calls.length = 0
    const fresh = await createUpload(t.db, attachmentInput(lesson.id), s3.deps)
    expect(s3.calls.sort()).toEqual([`DELETE ${pendingRow.storagePath}`, `DELETE ${pendingRow.uploadKey}`].sort())
    expect(s3.objects.has(pendingRow.uploadKey)).toBe(false)
    // The confirmed file stays; only its bookkeeping row goes.
    expect(s3.objects.has(doneRow.storagePath)).toBe(true)
    const left = await t.db.select({ id: uploads.id }).from(uploads)
    expect(left.map((r) => r.id)).toEqual([fresh.uploadId])
    expect(await t.db.select().from(attachments).where(eq(attachments.id, done.uploadId))).toHaveLength(1)
  })
})

describe('deleteAttachment', () => {
  it('deletes the row and the file', async () => {
    const { lesson } = await setup()
    const s3 = fakeS3()
    const created = await createUpload(t.db, attachmentInput(lesson.id, { size: 1 }), s3.deps)
    const row = await uploadRow(created.uploadId)
    s3.put(row.uploadKey, new Uint8Array(1))
    await confirmUpload(t.db, created.uploadId, s3.deps)
    expect(await toResult(() => deleteAttachment(t.db, 'nope', s3.deps))).toMatchObject({
      ok: false,
      code: 'not_found',
    })
    await deleteAttachment(t.db, created.uploadId, s3.deps)
    expect(s3.objects.has(row.storagePath)).toBe(false)
    expect(await t.db.select().from(attachments).where(eq(attachments.id, created.uploadId))).toEqual([])
  })
})
