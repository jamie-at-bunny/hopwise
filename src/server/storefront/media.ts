import { env, features, streamPlaybackAllowed } from '#/lib/env'
import { CDN_TTL, signCdnUrl } from '#/server/bunny/cdn'
import { imageUrl } from '#/server/bunny/images'
import { signEmbedUrl, signThumbnailUrl } from '#/server/bunny/stream'
import { isDemoVideoId, type MediaSigner } from './catalog'

const playback = streamPlaybackAllowed(env)

/**
 * The real signer: token-signed Stream embeds when Stream playback is
 * configured (never for the seed's demo video ids, which do not exist on
 * Bunny), signed CDN images, and Stream poster frames. Without BUNNY_STREAM_EMBED_TOKEN_KEY there
 * is no playback at all, except on localhost in development.
 */
export const mediaSigner: MediaSigner = {
  embedUrl(videoId, startAt) {
    if (!features.streamPlayback || isDemoVideoId(videoId)) return null
    return signEmbedUrl(videoId, { startAt, allowUnsigned: !playback.signed })
  },
  imageUrl: (path) => imageUrl(path),
  videoThumbnailUrl: (videoId) => (isDemoVideoId(videoId) ? null : signThumbnailUrl(videoId)),
}

/** Attachment downloads are signed for 15 minutes. */
export function attachmentUrl(storagePath: string): string | null {
  return signCdnUrl(storagePath, { expiresIn: CDN_TTL.attachment })
}
