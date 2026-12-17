import { features } from '#/lib/env'
import * as s3 from '../bunny/s3'
import * as streamApi from '../bunny/stream-api'

/**
 * The external calls the courses logic makes, injectable for tests. The
 * defaults talk to Bunny with the env keys.
 */
export interface StreamDeps {
  createVideo: (input: { title: string }) => Promise<{ guid: string }>
  getVideo: (videoId: string) => Promise<streamApi.StreamVideo>
  deleteVideo: (videoId: string) => Promise<void>
}

/**
 * Bunny Storage over S3 (../bunny/s3). The app never handles file bytes on
 * upload: it presigns a PUT for the browser, then inspects what arrived.
 */
export interface StorageDeps {
  presignPut: (input: { key: string; contentType: string; expiresIn: number }) => string
  headObject: (key: string) => Promise<s3.ObjectInfo | null>
  getObjectRange: (key: string, start: number, end: number) => Promise<Uint8Array | null>
  copyObject: (sourceKey: string, destKey: string) => Promise<void>
  deleteFile: (path: string) => Promise<void>
}

/** Deletes Stream videos and Storage files, logging (not throwing) on failure. */
export interface CleanupDeps {
  deleteVideo?: (videoId: string) => Promise<void>
  deleteFile?: (path: string) => Promise<void>
}

export async function cleanupBestEffort(
  deps: CleanupDeps,
  items: { videoIds?: Array<string | null>; paths?: Array<string | null> },
): Promise<void> {
  const jobs: Array<Promise<void>> = []
  for (const id of items.videoIds ?? []) {
    if (id && deps.deleteVideo) {
      jobs.push(
        deps.deleteVideo(id).catch((error: unknown) => {
          console.warn(`[courses] could not delete Stream video ${id}:`, error)
        }),
      )
    }
  }
  for (const path of items.paths ?? []) {
    if (path && deps.deleteFile) {
      jobs.push(
        deps.deleteFile(path).catch((error: unknown) => {
          console.warn(`[courses] could not delete Storage file ${path}:`, error)
        }),
      )
    }
  }
  await Promise.all(jobs)
}

export function defaultStreamDeps(): StreamDeps {
  return {
    createVideo: (input) => streamApi.createVideo(input),
    getVideo: (id) => streamApi.getVideo(id),
    deleteVideo: (id) => streamApi.deleteVideo(id),
  }
}

export const defaultStorageDeps: StorageDeps = {
  presignPut: ({ key, contentType, expiresIn }) =>
    s3.presignUrl({ method: 'PUT', key, expiresIn, signedHeaders: { 'content-type': contentType } }),
  headObject: (key) => s3.headObject(key),
  getObjectRange: (key, start, end) => s3.getObjectRange(key, start, end),
  copyObject: (from, to) => s3.copyObject(from, to),
  deleteFile: (path) => s3.deleteObject(path),
}

/** Cleanup with whatever is configured; unconfigured services are skipped. */
export function defaultCleanupDeps(): CleanupDeps {
  return {
    ...(features.stream ? { deleteVideo: (id: string) => streamApi.deleteVideo(id) } : {}),
    ...(s3.s3Config() ? { deleteFile: (p: string) => s3.deleteObject(p) } : {}),
  }
}
