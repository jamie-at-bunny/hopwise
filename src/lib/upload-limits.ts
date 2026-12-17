import { formatBytes } from './format'

/**
 * Upload limits shared by the server (src/server/courses/uploads.ts, which
 * enforces them) and the browser (which checks first, for a quicker answer).
 */

export const ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp'

export const UPLOAD_MESSAGES = {
  attachmentTooLarge: `Attachments can be up to ${formatBytes(ATTACHMENT_MAX_BYTES)}.`,
  imageTooLarge: `Images can be up to ${formatBytes(IMAGE_MAX_BYTES)}.`,
  empty: 'That file is empty.',
  imageType: 'Use a PNG, JPEG or WebP image.',
} as const

/** A quick check in the browser; null when the file may be sent. */
export function precheckUpload(
  kind: 'attachment' | 'image',
  file: { name: string; size: number; type: string },
): string | null {
  if (file.size === 0) return UPLOAD_MESSAGES.empty
  if (kind === 'attachment') {
    return file.size > ATTACHMENT_MAX_BYTES ? UPLOAD_MESSAGES.attachmentTooLarge : null
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  const typeOk = !file.type || /^image\/(png|jpeg|webp)$/.test(file.type)
  if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext) || !typeOk) return UPLOAD_MESSAGES.imageType
  return file.size > IMAGE_MAX_BYTES ? UPLOAD_MESSAGES.imageTooLarge : null
}
