import { features } from '#/lib/env'
import { CDN_TTL, signCdnUrl, type CdnConfig } from './cdn'

/**
 * Signed (24h) CDN URL for an image stored in Bunny Storage, such as
 * `courses.thumbnail_path` or `school.logo_path`. Null when the path is
 * empty or storage / the CDN is not configured. Server-only: call it in a
 * server function or loader and pass the URL to the page. Pass `config` in
 * tests.
 */
export function imageUrl(path: string | null | undefined, opts: { config?: CdnConfig } = {}): string | null {
  if (!path) return null
  if (opts.config) return signCdnUrl(path, { expiresIn: CDN_TTL.image, config: opts.config })
  if (!features.storage) return null
  return signCdnUrl(path, { expiresIn: CDN_TTL.image })
}
