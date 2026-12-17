import { describe, expect, it, vi } from 'vitest'
import { StreamApiError, createVideo, deleteVideo, getVideo } from '#/server/bunny/stream-api'

const config = { libraryId: '133', apiKey: 'lib-key' }

function fakeFetch(status = 200, body: unknown = {}) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(status === 204 ? null : JSON.stringify(body), { status }),
  )
}
const call = (f: ReturnType<typeof fakeFetch>, i = 0) => {
  const [url, init] = f.mock.calls[i]!
  return { url: String(url), init: init!, headers: init!.headers as Record<string, string> }
}

describe('Bunny Stream client', () => {
  it('creates a video', async () => {
    const f = fakeFetch(200, { guid: 'abc', title: 'Intro' })
    const v = await createVideo({ title: 'Intro' }, { config, fetch: f })
    expect(v.guid).toBe('abc')
    const c = call(f)
    expect(c.url).toBe('https://video.bunnycdn.com/library/133/videos')
    expect(c.init.method).toBe('POST')
    expect(c.headers.AccessKey).toBe('lib-key')
    expect(c.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(c.init.body as string)).toEqual({ title: 'Intro' })
  })

  it('gets and deletes videos, treating a missing video as deleted', async () => {
    const f = fakeFetch(200, { guid: 'abc', length: 42, status: 4 })
    expect((await getVideo('abc', { config, fetch: f })).length).toBe(42)
    expect(call(f).url).toBe('https://video.bunnycdn.com/library/133/videos/abc')
    expect(call(f).init.method).toBe('GET')

    const d = fakeFetch(200, { success: true })
    await deleteVideo('abc', { config, fetch: d })
    expect(call(d).init.method).toBe('DELETE')
    await expect(deleteVideo('abc', { config, fetch: fakeFetch(404) })).resolves.toBeUndefined()
    await expect(getVideo('abc', { config, fetch: fakeFetch(401, { message: 'no' }) })).rejects.toBeInstanceOf(
      StreamApiError,
    )
  })
})
