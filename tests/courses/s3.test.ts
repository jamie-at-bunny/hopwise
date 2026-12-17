import { describe, expect, it } from 'vitest'
import {
  copyObject,
  deleteObject,
  encodeKey,
  getObjectRange,
  headObject,
  objectUrl,
  presignAbsoluteUrl,
  presignUrl,
  signV4,
  type S3Config,
} from '#/server/bunny/s3'

/**
 * AWS Signature Version 4 test vectors from the Amazon S3 API reference
 * ("Authenticating Requests: Using Query Parameters" and "Signature
 * Calculations for the Authorization Header: Transferring Payload in a
 * Single Chunk"). Same credentials, region and date in every example.
 */
const aws = {
  region: 'us-east-1',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
}
const date = new Date('2013-05-24T00:00:00Z')
const host = 'https://examplebucket.s3.amazonaws.com'

describe('SigV4 against the AWS S3 examples', () => {
  it('presigned GET (query parameters)', () => {
    const url = presignAbsoluteUrl({
      method: 'GET',
      url: new URL(`${host}/test.txt`),
      expiresIn: 86400,
      date,
      config: aws,
    })
    const u = new URL(url)
    expect(u.searchParams.get('X-Amz-Signature')).toBe(
      'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    )
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    )
  })

  it('PUT Object with a signed payload and an encoded key', () => {
    const { signature, signedHeaders: names } = signV4({
      method: 'PUT',
      url: new URL(`${host}/${encodeKey('test$file.text')}`),
      headers: {
        date: 'Fri, 24 May 2013 00:00:00 GMT',
        'x-amz-date': '20130524T000000Z',
        'x-amz-storage-class': 'REDUCED_REDUNDANCY',
        'x-amz-content-sha256': '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
      },
      payloadHash: '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
      date,
      config: aws,
    })
    expect(names).toBe('date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class')
    expect(signature).toBe('98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd')
  })
})

const bunny: S3Config = {
  endpoint: 'https://uk-s3.storage.bunnycdn.com',
  bucket: 'hopwise-files',
  region: 'uk',
  accessKeyId: 'hopwise-files',
  secretAccessKey: 'zone-password',
}
const clock = () => new Date('2026-11-22T10:00:00Z')

describe('Bunny Storage presigned PUT', () => {
  it('is path-style on the regional S3 host, with the content type signed and a 10 minute expiry', () => {
    const url = new URL(
      presignUrl(
        {
          method: 'PUT',
          key: 'lessons/l1/uploads/abc',
          expiresIn: 600,
          signedHeaders: { 'content-type': 'image/png' },
        },
        { config: bunny, now: clock },
      ),
    )
    expect(url.origin).toBe('https://uk-s3.storage.bunnycdn.com')
    expect(url.pathname).toBe('/hopwise-files/lessons/l1/uploads/abc')
    const q = Object.fromEntries(url.searchParams)
    expect(q).toMatchObject({
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': 'hopwise-files/20261122/uk/s3/aws4_request',
      'X-Amz-Date': '20261122T100000Z',
      'X-Amz-Expires': '600',
      'X-Amz-SignedHeaders': 'content-type;host',
    })
    expect(q['X-Amz-Signature']).toMatch(/^[0-9a-f]{64}$/)
    // Same inputs, same URL; a different signed type, a different signature.
    const again = presignUrl(
      { method: 'PUT', key: 'lessons/l1/uploads/abc', expiresIn: 600, signedHeaders: { 'content-type': 'image/jpeg' } },
      { config: bunny, now: clock },
    )
    expect(new URL(again).searchParams.get('X-Amz-Signature')).not.toBe(q['X-Amz-Signature'])
  })

  it('encodes keys segment by segment and refuses dot segments', () => {
    expect(encodeKey("a b/(c)!*'~.-_")).toBe('a%20b/%28c%29%21%2A%27~.-_')
    expect(objectUrl('/images/x.png', bunny).href).toBe('https://uk-s3.storage.bunnycdn.com/hopwise-files/images/x.png')
    for (const bad of ['', 'a//b', '../x', 'a/./b']) expect(() => objectUrl(bad, bunny)).toThrow(/Invalid storage key/)
    expect(() => presignUrl({ method: 'PUT', key: 'x', expiresIn: 0 }, { config: bunny })).toThrow()
    expect(() => presignUrl({ method: 'PUT', key: 'x', expiresIn: 604801 }, { config: bunny })).toThrow()
    expect(() => presignUrl({ method: 'PUT', key: 'x', expiresIn: 60 }, { config: null })).toThrow(/not configured/)
  })
})

describe('Bunny Storage server-side requests', () => {
  function fakeFetch(status: number, headers: Record<string, string> = {}, body: BodyInit | null = null) {
    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = []
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), method: init!.method!, headers: init!.headers as Record<string, string> })
      return new Response(status === 204 || status === 404 || init?.method === 'HEAD' ? null : body, {
        status,
        headers,
      })
    }) as typeof fetch
    return { f, calls }
  }

  it('HEADs with a signed Authorization header', async () => {
    const { f, calls } = fakeFetch(200, { 'content-length': '1234', 'content-type': 'image/png', etag: '"e"' })
    expect(await headObject('lessons/l1/a.png', { config: bunny, fetch: f, now: clock })).toEqual({
      size: 1234,
      contentType: 'image/png',
      etag: '"e"',
    })
    const c = calls[0]!
    expect(c.method).toBe('HEAD')
    expect(c.url).toBe('https://uk-s3.storage.bunnycdn.com/hopwise-files/lessons/l1/a.png')
    expect(c.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=hopwise-files\/20261122\/uk\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    )
    expect(c.headers['x-amz-date']).toBe('20261122T100000Z')
    expect(await headObject('x', { config: bunny, fetch: fakeFetch(404).f })).toBeNull()
    await expect(headObject('x', { config: bunny, fetch: fakeFetch(403).f })).rejects.toThrow(/403/)
  })

  it('reads a byte range, copies and deletes', async () => {
    const range = fakeFetch(206, {}, new Uint8Array([1, 2, 3]))
    expect(await getObjectRange('k', 0, 63, { config: bunny, fetch: range.f })).toEqual(new Uint8Array([1, 2, 3]))
    expect(range.calls[0]!.headers.range).toBe('bytes=0-63')
    expect(range.calls[0]!.headers.authorization).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date')
    expect(
      await getObjectRange('k', 0, 1, { config: bunny, fetch: fakeFetch(206, {}, new Uint8Array([9, 8, 7])).f }),
    ).toEqual(new Uint8Array([9, 8]))

    const copy = fakeFetch(200)
    await copyObject('lessons/l1/uploads/u 1', 'lessons/l1/final.png', { config: bunny, fetch: copy.f })
    expect(copy.calls[0]).toMatchObject({
      method: 'PUT',
      url: 'https://uk-s3.storage.bunnycdn.com/hopwise-files/lessons/l1/final.png',
    })
    expect(copy.calls[0]!.headers['x-amz-copy-source']).toBe('/hopwise-files/lessons/l1/uploads/u%201')
    await expect(copyObject('a', 'b', { config: bunny, fetch: fakeFetch(404).f })).rejects.toThrow(/404/)

    const del = fakeFetch(204)
    await deleteObject('lessons/l1/a.png', { config: bunny, fetch: del.f })
    expect(del.calls[0]!.method).toBe('DELETE')
    await expect(deleteObject('x', { config: bunny, fetch: fakeFetch(404).f })).resolves.toBeUndefined()
    await expect(deleteObject('x', { config: bunny, fetch: fakeFetch(500).f })).rejects.toThrow(/500/)
  })
})
