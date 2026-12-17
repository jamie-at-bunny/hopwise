import { and, eq, inArray, isNull, lt, or } from 'drizzle-orm'
import type { Db } from '#/db'
import { attachments, courses, school, uploads, type Attachment, type Upload, type UploadKind } from '#/db/schema'
import { createId } from '#/lib/id'
import { ATTACHMENT_MAX_BYTES, IMAGE_MAX_BYTES, UPLOAD_MESSAGES } from '#/lib/upload-limits'
import { consumeRateLimit, type RateLimitRule } from '../rate-limit'
import { getCourse } from './courses'
import { getLesson } from './curriculum'
import { cleanupBestEffort, type StorageDeps } from './deps'
import { CoursesError, notFound } from './errors'
import { SCHOOL_ID } from '../school'

/**
 * Lesson attachments, course thumbnails and the school logo go straight
 * from the browser to Bunny Storage; no file bytes pass through the app.
 *
 * 1. createUpload checks the target and the declared name, size and type,
 *    picks the staging and final keys and records a `pending`
 *    row. It returns a 10 minute presigned PUT for the staging key, with
 *    the Content-Type signed in.
 * 2. The browser PUTs the file to that URL.
 * 3. confirmUpload HEADs the staging object (size against the limit and the
 *    declared size), copies it inside the zone to the final key, deletes
 *    the staging object and checks the final one again (for images the
 *    first bytes are sniffed: PNG, JPEG or WebP only). The browser never
 *    had a URL for the final key, so what was checked is what is served,
 *    even if the presigned PUT is replayed. Anything wrong: both objects
 *    are deleted and the row is `rejected`. Otherwise the attachment row,
 *    thumbnail or logo points at the final key and any replaced file is
 *    deleted.
 *
 * Pending uploads older than a day are swept up the next time the school
 * creates an upload.
 */

export { ATTACHMENT_MAX_BYTES, IMAGE_MAX_BYTES }
const UPLOAD_URL_TTL_SECONDS = 10 * 60
/** Unconfirmed uploads older than this are deleted. */
export const STALE_UPLOAD_MS = 24 * 60 * 60_000
/** A confirm that has not finished in this time no longer holds the row. */
const CHECK_LEASE_MS = 2 * 60_000
export const UPLOAD_CREATE_LIMIT: RateLimitRule = { max: 300, windowMs: 60 * 60_000 }
const SNIFF_BYTES = 64

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
type ImageType = (typeof IMAGE_TYPES)[number]
const IMAGE_EXTENSIONS: Readonly<Record<string, ImageType>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}
const EXTENSION_FOR: Readonly<Record<ImageType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

export const UPLOAD_ERRORS = {
  notConfigured: 'File uploads need Bunny Storage keys.',
  ...UPLOAD_MESSAGES,
  notImage: 'That file is not a PNG, JPEG or WebP image. SVG and other formats are not accepted.',
  missing: 'The file did not reach storage. Upload it again.',
  mismatch: 'The file in storage is not the one you chose. Upload it again.',
  rejected: 'This upload was not accepted. Upload the file again.',
  checking: 'This upload is still being checked. Try again in a moment.',
  rateLimited: 'Too many uploads in the last hour. Try again later.',
} as const

function maxBytesFor(kind: UploadKind): number {
  return kind === 'attachment' ? ATTACHMENT_MAX_BYTES : IMAGE_MAX_BYTES
}

const tooLarge = (kind: UploadKind) =>
  kind === 'attachment' ? UPLOAD_ERRORS.attachmentTooLarge : UPLOAD_ERRORS.imageTooLarge

/** `My Notes (final).PDF` -> `My-Notes-final.PDF`. Never empty, at most 100 chars. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext =
    dot > 0
      ? base
          .slice(dot + 1)
          .replace(/[^A-Za-z0-9]/g, '')
          .slice(0, 10)
      : ''
  const cleanStem =
    stem
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 100 - (ext ? ext.length + 1 : 0)) || 'file'
  return ext ? `${cleanStem}.${ext}` : cleanStem
}

function displayName(name: string): string {
  return name.split(/[\\/]/).pop()!.trim().slice(0, 255) || safeFileName(name)
}

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

/** Sniffs the first bytes so a renamed file cannot pass as an image. */
function sniffImageType(bytes: Uint8Array): ImageType | null {
  const at = (i: number) => bytes[i] ?? -1
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to))
  if (at(0) === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return null
}

/**
 * Types an attachment is served with as uploaded. They either download or
 * render without running script (PDF viewer, images, media). Anything else,
 * including whatever the browser claimed for an .html or .svg file, is
 * stored as application/octet-stream, so it downloads.
 */
const SAFE_ATTACHMENT_TYPES: ReadonlySet<string> = new Set([
  'application/pdf',
  'application/zip',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'audio/mpeg',
  'audio/mp4',
  'video/mp4',
])

/** Extensions a browser (or a CDN guessing from the name) might treat as active content. */
const ACTIVE_EXTENSIONS: ReadonlySet<string> = new Set([
  'html',
  'htm',
  'xhtml',
  'xht',
  'shtml',
  'mht',
  'mhtml',
  'svg',
  'svgz',
  'xml',
  'xsl',
  'xslt',
  'js',
  'mjs',
  'cjs',
  'swf',
  'hta',
  'php',
])

function attachmentContentType(declared: string): string {
  const type = declared.split(';')[0]!.trim().toLowerCase()
  return SAFE_ATTACHMENT_TYPES.has(type) ? type : 'application/octet-stream'
}

/**
 * The file name used in the storage path: filename-safe, and never ending
 * in an active-content extension (`page.html` -> `page-html.bin`). The
 * original name is kept on the row for display.
 */
function attachmentKeyName(name: string): string {
  const safe = safeFileName(name)
  const dot = safe.lastIndexOf('.')
  const ext = dot > 0 ? safe.slice(dot + 1).toLowerCase() : ''
  return ACTIVE_EXTENSIONS.has(ext) ? `${safe.slice(0, dot)}-${ext}.bin` : safe
}

/** PNG, JPEG or WebP by both declared type and extension; the type the PUT is signed with. */
function imageContentType(filename: string, declared: string): ImageType {
  const fromExt = IMAGE_EXTENSIONS[extensionOf(filename)]
  const type = declared.split(';')[0]!.trim().toLowerCase()
  if (!fromExt) throw new CoursesError('invalid', UPLOAD_ERRORS.imageType, 'file')
  if (!type) return fromExt
  if (!(IMAGE_TYPES as readonly string[]).includes(type)) {
    throw new CoursesError('invalid', UPLOAD_ERRORS.imageType, 'file')
  }
  return type as ImageType
}

export interface CreateUploadInput {
  kind: UploadKind
  lessonId?: string | null
  courseId?: string | null
  filename: string
  size: number
  contentType: string
}

export interface CreatedUpload {
  uploadId: string
  url: string
  method: 'PUT'
  /** Send exactly these with the PUT (they are signed). */
  headers: Record<string, string>
  expiresAt: string
}

export async function createUpload(
  db: Db,
  input: CreateUploadInput,
  storage: StorageDeps,
  now: Date = new Date(),
): Promise<CreatedUpload> {
  const { kind } = input
  const filename = typeof input.filename === 'string' ? input.filename : ''
  if (!filename.trim()) throw new CoursesError('invalid', 'Choose a file to upload.', 'file')
  if (!Number.isSafeInteger(input.size) || input.size < 0) {
    throw new CoursesError('invalid', 'Choose a file to upload.', 'file')
  }
  if (input.size === 0) throw new CoursesError('invalid', UPLOAD_ERRORS.empty, 'file')
  if (input.size > maxBytesFor(kind)) throw new CoursesError('invalid', tooLarge(kind), 'file')

  const id = createId()
  let lessonId: string | null = null
  let courseId: string | null = null
  let storagePath: string
  let contentType: string
  if (kind === 'attachment') {
    if (!input.lessonId) throw notFound('Lesson')
    const lesson = await getLesson(db, input.lessonId)
    lessonId = lesson.id
    courseId = lesson.courseId
    contentType = attachmentContentType(input.contentType ?? '')
    storagePath = `lessons/${lesson.id}/${id}-${attachmentKeyName(filename)}`
  } else if (kind === 'course-thumbnail' || kind === 'logo') {
    if (kind === 'course-thumbnail') {
      if (!input.courseId) throw notFound()
      courseId = (await getCourse(db, input.courseId)).id
    }
    const type = imageContentType(filename, input.contentType ?? '')
    contentType = type
    const stem = safeFileName(filename).replace(/\.[^.]*$/, '') || 'image'
    const folder = kind === 'logo' ? 'logo' : `courses/${courseId}`
    storagePath = `images/${folder}/${id}-${stem}.${EXTENSION_FOR[type]}`
  } else {
    throw new CoursesError('invalid', 'Unknown upload kind.', 'kind')
  }

  const limit = await consumeRateLimit(db, 'uploads', UPLOAD_CREATE_LIMIT, now)
  if (!limit.allowed) throw new CoursesError('blocked', UPLOAD_ERRORS.rateLimited, 'file')

  await cleanupStaleUploads(db, storage, now)

  const uploadKey = `uploads/${id}`
  await db.insert(uploads).values({
    id,
    kind,
    lessonId,
    courseId,
    uploadKey,
    storagePath,
    filename: displayName(filename),
    declaredSize: input.size,
    contentType,
    status: 'pending',
    createdAt: now,
  })
  const url = storage.presignPut({ key: uploadKey, contentType, expiresIn: UPLOAD_URL_TTL_SECONDS })
  return {
    uploadId: id,
    url,
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    expiresAt: new Date(now.getTime() + UPLOAD_URL_TTL_SECONDS * 1000).toISOString(),
  }
}

type ConfirmedUpload =
  { kind: 'attachment'; attachment: Attachment } | { kind: 'course-thumbnail' | 'logo'; path: string }

class Rejection extends Error {}

export async function confirmUpload(
  db: Db,
  uploadId: string,
  storage: StorageDeps,
  now: Date = new Date(),
): Promise<ConfirmedUpload> {
  const row = await getUpload(db, uploadId)
  if (row.status === 'confirmed') return confirmedResult(db, row)
  if (row.status === 'rejected') throw new CoursesError('invalid', row.error ?? UPLOAD_ERRORS.rejected, 'file')

  // One confirm at a time per upload; a crashed one lets go after the lease.
  const [claimed] = await db
    .update(uploads)
    .set({ checkingAt: now })
    .where(
      and(
        eq(uploads.id, row.id),
        eq(uploads.status, 'pending'),
        or(isNull(uploads.checkingAt), lt(uploads.checkingAt, new Date(now.getTime() - CHECK_LEASE_MS))),
      ),
    )
    .returning()
  if (!claimed) {
    const fresh = await getUpload(db, uploadId)
    if (fresh.status === 'confirmed') return confirmedResult(db, fresh)
    if (fresh.status === 'rejected') throw new CoursesError('invalid', fresh.error ?? UPLOAD_ERRORS.rejected, 'file')
    throw new CoursesError('invalid', UPLOAD_ERRORS.checking, 'file')
  }

  try {
    const size = await verifyObject(db, claimed, storage)
    const result = await applyUpload(db, claimed, size, storage)
    await db
      .update(uploads)
      .set({ status: 'confirmed', sizeBytes: size, confirmedAt: now, checkingAt: null })
      .where(eq(uploads.id, claimed.id))
    return result
  } catch (error) {
    if (error instanceof Rejection) {
      await cleanupBestEffort(storage, { paths: [claimed.uploadKey, claimed.storagePath] })
      await db
        .update(uploads)
        .set({ status: 'rejected', error: error.message, checkingAt: null })
        .where(eq(uploads.id, claimed.id))
      throw new CoursesError('invalid', error.message, 'file')
    }
    // Storage or the database failed: let a retry try again straight away.
    await db
      .update(uploads)
      .set({ checkingAt: null })
      .where(eq(uploads.id, claimed.id))
      .catch(() => {})
    throw error
  }
}

async function getUpload(db: Db, uploadId: string): Promise<Upload> {
  const [row] = await db.select().from(uploads).where(eq(uploads.id, uploadId)).limit(1)
  if (!row) throw notFound('Upload')
  return row
}

async function confirmedResult(db: Db, row: Upload): Promise<ConfirmedUpload> {
  if (row.kind === 'attachment') {
    const [attachment] = await db.select().from(attachments).where(eq(attachments.id, row.id)).limit(1)
    if (!attachment) throw notFound('Attachment')
    return { kind: 'attachment', attachment }
  }
  return { kind: row.kind, path: row.storagePath }
}

/** Checks what arrived and moves it to the final key. Returns its size; throws Rejection. */
async function verifyObject(db: Db, row: Upload, storage: StorageDeps): Promise<number> {
  const limit = maxBytesFor(row.kind)
  const checkSize = (size: number) => {
    if (size > limit) throw new Rejection(tooLarge(row.kind))
    if (size === 0) throw new Rejection(UPLOAD_ERRORS.empty)
    if (size !== row.declaredSize) throw new Rejection(UPLOAD_ERRORS.mismatch)
  }

  const staged = await storage.headObject(row.uploadKey)
  if (!staged) throw new Rejection(UPLOAD_ERRORS.missing)
  checkSize(staged.size)
  await targetExists(db, row)

  await storage.copyObject(row.uploadKey, row.storagePath)
  await cleanupBestEffort(storage, { paths: [row.uploadKey] })

  // The browser cannot write to the final key, so this is what gets served.
  const final = await storage.headObject(row.storagePath)
  if (!final) throw new Rejection(UPLOAD_ERRORS.missing)
  checkSize(final.size)
  if (row.kind !== 'attachment') {
    const head = await storage.getObjectRange(row.storagePath, 0, SNIFF_BYTES - 1)
    const sniffed = head ? sniffImageType(head) : null
    if (!sniffed || sniffed !== row.contentType) throw new Rejection(UPLOAD_ERRORS.notImage)
  }
  return final.size
}

async function targetExists(db: Db, row: Upload): Promise<void> {
  try {
    if (row.kind === 'attachment') await getLesson(db, row.lessonId ?? '')
    if (row.kind === 'course-thumbnail') await getCourse(db, row.courseId ?? '')
  } catch (error) {
    if (error instanceof CoursesError && error.code === 'not_found') {
      throw new Rejection(row.kind === 'attachment' ? 'That lesson no longer exists.' : 'That course no longer exists.')
    }
    throw error
  }
}

async function applyUpload(db: Db, row: Upload, size: number, storage: StorageDeps): Promise<ConfirmedUpload> {
  if (row.kind === 'attachment') {
    await db
      .insert(attachments)
      .values({
        id: row.id,
        lessonId: row.lessonId!,
        name: row.filename,
        storagePath: row.storagePath,
        sizeBytes: size,
        contentType: row.contentType,
      })
      .onConflictDoNothing()
    return confirmedResult(db, row)
  }
  let previous: string | null
  if (row.kind === 'course-thumbnail') {
    const course = await getCourse(db, row.courseId ?? '')
    previous = course.thumbnailPath
    await db.update(courses).set({ thumbnailPath: row.storagePath }).where(eq(courses.id, course.id))
  } else {
    const [current] = await db
      .select({ logoPath: school.logoPath })
      .from(school)
      .where(eq(school.id, SCHOOL_ID))
      .limit(1)
    previous = current?.logoPath ?? null
    await db.update(school).set({ logoPath: row.storagePath }).where(eq(school.id, SCHOOL_ID))
  }
  if (previous && previous !== row.storagePath) {
    await cleanupBestEffort(storage, { paths: [previous] })
  }
  return { kind: row.kind, path: row.storagePath }
}

/**
 * Deletes the school's uploads that were never confirmed within a day
 * (their staging and final objects, then the row), and the rows of old
 * confirmed or rejected uploads. A row whose objects could not be deleted
 * is kept for the next sweep.
 */
async function cleanupStaleUploads(
  db: Db,
  storage: Pick<StorageDeps, 'deleteFile'>,
  now: Date = new Date(),
  batch = 50,
): Promise<{ removed: number }> {
  const stale = await db
    .select()
    .from(uploads)
    .where(and(lt(uploads.createdAt, new Date(now.getTime() - STALE_UPLOAD_MS))))
    .limit(batch)
  if (stale.length === 0) return { removed: 0 }
  const done: string[] = []
  await Promise.all(
    stale.map(async (row) => {
      try {
        const keys = row.status === 'confirmed' ? [] : [row.uploadKey, row.storagePath]
        for (const key of keys) await storage.deleteFile(key)
        done.push(row.id)
      } catch (error) {
        console.warn(`[uploads] could not delete stale upload ${row.id}:`, error)
      }
    }),
  )
  if (done.length > 0) {
    await db.delete(uploads).where(inArray(uploads.id, done))
  }
  return { removed: done.length }
}

export async function deleteAttachment(
  db: Db,
  attachmentId: string,
  storage: Partial<Pick<StorageDeps, 'deleteFile'>>,
): Promise<{ id: string }> {
  const [row] = await db.select().from(attachments).where(eq(attachments.id, attachmentId)).limit(1)
  if (!row) throw notFound('Attachment')
  await db.delete(attachments).where(eq(attachments.id, row.id))
  await cleanupBestEffort({ deleteFile: storage.deleteFile }, { paths: [row.storagePath] })
  return { id: row.id }
}
