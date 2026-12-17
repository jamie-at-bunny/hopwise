import type { VideoStatus } from '#/db/schema'
import { StreamNotConfiguredError, streamConfig, type StreamConfig } from './stream'

/** `AccessKey` is the library API key. The pure signing helpers live in ./stream. */

const STREAM_API = 'https://video.bunnycdn.com'

/** The subset of Bunny's VideoModel (camelCase) this app reads. */
export interface StreamVideo {
  guid: string
  title: string | null
  /** Seconds. */
  length: number
  /** VideoModel status (not the webhook enum): see videoStatusFromModel. */
  status: number
  /** 0-100. */
  encodeProgress: number
  availableResolutions: string | null
  collectionId: string | null
  thumbnailFileName: string | null
  storageSize?: number
  dateUploaded?: string
}

interface StreamApiOptions {
  config?: StreamConfig | null
  fetch?: typeof fetch
}

export class StreamApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'StreamApiError'
  }
}

function resolve(opts: StreamApiOptions) {
  const config = opts.config === undefined ? streamConfig() : opts.config
  if (!config) throw new StreamNotConfiguredError('BUNNY_STREAM_LIBRARY_ID')
  if (!config.apiKey) throw new StreamNotConfiguredError('BUNNY_STREAM_API_KEY')
  return { libraryId: config.libraryId, apiKey: config.apiKey, fetch: opts.fetch ?? fetch }
}

async function request<T>(
  opts: StreamApiOptions,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const { libraryId, apiKey, fetch: doFetch } = resolve(opts)
  const url = `${STREAM_API}/library/${encodeURIComponent(libraryId)}${path}`
  const headers: Record<string, string> = { AccessKey: apiKey, Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await doFetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new StreamApiError(
      res.status,
      `Bunny Stream ${method} ${path} failed (${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`,
    )
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** `POST /library/{id}/videos`: an empty video entry to TUS-upload into. */
export async function createVideo(input: { title: string }, opts: StreamApiOptions = {}): Promise<StreamVideo> {
  const body = { title: input.title.slice(0, 255) }
  const video = await request<StreamVideo>(opts, 'POST', '/videos', body)
  if (!video?.guid) throw new StreamApiError(502, 'Bunny Stream createVideo returned no guid')
  return video
}

/** `GET /library/{id}/videos/{videoId}`. */
export async function getVideo(videoId: string, opts: StreamApiOptions = {}): Promise<StreamVideo> {
  return request<StreamVideo>(opts, 'GET', `/videos/${encodeURIComponent(videoId)}`)
}

/** `DELETE /library/{id}/videos/{videoId}`. A video that is already gone is fine. */
export async function deleteVideo(videoId: string, opts: StreamApiOptions = {}): Promise<void> {
  try {
    await request<unknown>(opts, 'DELETE', `/videos/${encodeURIComponent(videoId)}`)
  } catch (error) {
    if (error instanceof StreamApiError && error.status === 404) return
    throw error
  }
}

/**
 * VideoModel.status -> lesson video status. This is a different enum from
 * the webhook one: 0 Created, 1 Uploaded, 2 Processing, 3 Transcoding,
 * 4 Finished, 5 Error, 6 UploadFailed, 7 JitSegmenting, 8 JitPlaylistsCreated.
 * A transcoding video with at least one finished resolution is already
 * playable, which matches the webhook's "resolution finished" (ready).
 */
export function videoStatusFromModel(video: Pick<StreamVideo, 'status' | 'availableResolutions'>): VideoStatus {
  switch (video.status) {
    case 0:
      return 'uploading'
    case 1:
    case 2:
    case 7:
      return 'processing'
    case 3:
      return video.availableResolutions?.trim() ? 'ready' : 'processing'
    case 4:
    case 8:
      return 'ready'
    case 5:
    case 6:
      return 'failed'
    default:
      return 'processing'
  }
}
