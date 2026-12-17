import { createHash, createHmac } from 'node:crypto'
import { env } from '#/lib/env'

/**
 * Bunny Storage over its S3-compatible API, signed with AWS Signature
 * Version 4 (`AWS4-HMAC-SHA256`, service `s3`) using node:crypto only.
 *
 * - Access key id = storage zone name, secret = storage zone password,
 *   region = the zone's region code (`de`, `uk`, ...).
 * - Path-style URLs: `https://{region}-s3.storage.bunnycdn.com/{zone}/{key}`.
 * - The browser uploads with a presigned PUT (presignUrl); the server only
 *   ever HEADs, reads the first bytes of, copies and deletes objects.
 *
 * Downloads never come from here: files are served by the token-auth pull
 * zone (signCdnUrl in ./cdn). Keys are relative to the zone root, e.g.
 * `images/logo/abc-logo.png`.
 *
 * The signer is checked against the AWS documentation's test vectors in
 * tests/courses/s3.test.ts.
 */

export interface S3Config {
  /** Origin, e.g. `https://de-s3.storage.bunnycdn.com`. */
  endpoint: string
  /** The storage zone (the bucket in the path). */
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}

interface S3Options {
  config?: S3Config | null
  fetch?: typeof fetch
  /** Clock, for tests. */
  now?: () => Date
}

class StorageNotConfiguredError extends Error {
  constructor() {
    super('Bunny Storage is not configured (BUNNY_STORAGE_ZONE / BUNNY_STORAGE_PASSWORD)')
    this.name = 'StorageNotConfiguredError'
  }
}

class StorageApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'StorageApiError'
  }
}

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD'
/** Longest presigned URL S3 (and Bunny) accept: 7 days. */
const MAX_PRESIGN_SECONDS = 7 * 24 * 60 * 60

function s3Endpoint(region: string): string {
  return `https://${region}-s3.storage.bunnycdn.com`
}

export function s3Config(): S3Config | null {
  if (!env.BUNNY_STORAGE_ZONE || !env.BUNNY_STORAGE_PASSWORD) return null
  return {
    endpoint: (env.BUNNY_STORAGE_S3_ENDPOINT ?? s3Endpoint(env.BUNNY_STORAGE_REGION)).replace(/\/+$/, ''),
    bucket: env.BUNNY_STORAGE_ZONE,
    region: env.BUNNY_STORAGE_REGION,
    accessKeyId: env.BUNNY_STORAGE_ZONE,
    secretAccessKey: env.BUNNY_STORAGE_PASSWORD,
  }
}

/** RFC 3986 percent-encoding: everything but `A-Z a-z 0-9 - _ . ~`, uppercase hex. */
function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** `images/a b/ü+.png` -> `images/a%20b/%C3%BC%2B.png` (slashes kept, no normalising). */
export function encodeKey(key: string): string {
  return key.split('/').map(uriEncode).join('/')
}

/** Path-style object URL: `{endpoint}/{bucket}/{encoded key}`. */
export function objectUrl(key: string, config: S3Config): URL {
  const clean = key.replace(/^\/+/, '')
  if (!clean || clean.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new Error(`Invalid storage key: ${JSON.stringify(key)}`)
  }
  return new URL(`${config.endpoint.replace(/\/+$/, '')}/${uriEncode(config.bucket)}/${encodeKey(clean)}`)
}

const sha256Hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()

/** `20130524T000000Z` */
function amzDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}

function canonicalQuery(params: Array<[string, string]>): string {
  return params
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
}

/** The URL's pathname is already encoded (objectUrl / new URL); S3 signs it as sent. */
function canonicalUri(url: URL): string {
  return url.pathname || '/'
}

interface SignInput {
  method: string
  url: URL
  /** Header name -> value; names are lowercased here. `host` is added from the URL. */
  headers: Record<string, string>
  /** Query parameters to sign, in addition to the URL's own. */
  query?: Array<[string, string]>
  payloadHash: string
  date: Date
  config: Pick<S3Config, 'region' | 'accessKeyId' | 'secretAccessKey'>
}

export function signV4(input: SignInput): {
  signature: string
  signedHeaders: string
  canonicalRequest: string
  stringToSign: string
  credentialScope: string
} {
  const day = amzDate(input.date).slice(0, 8)
  const credentialScope = `${day}/${input.config.region}/s3/aws4_request`
  const headers = new Map<string, string>()
  headers.set('host', input.url.host)
  for (const [name, value] of Object.entries(input.headers)) {
    headers.set(name.toLowerCase(), value.trim().replace(/\s+/g, ' '))
  }
  const names = [...headers.keys()].sort()
  const signedHeaders = names.join(';')
  const params: Array<[string, string]> = [...input.url.searchParams.entries(), ...(input.query ?? [])]
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri(input.url),
    canonicalQuery(params),
    names.map((n) => `${n}:${headers.get(n)}\n`).join(''),
    signedHeaders,
    input.payloadHash,
  ].join('\n')
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate(input.date), credentialScope, sha256Hex(canonicalRequest)].join(
    '\n',
  )
  const kDate = hmac(`AWS4${input.config.secretAccessKey}`, day)
  const kRegion = hmac(kDate, input.config.region)
  const kService = hmac(kRegion, 's3')
  const kSigning = hmac(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  return { signature, signedHeaders, canonicalRequest, stringToSign, credentialScope }
}

/**
 * Query-string authentication (a presigned URL) for any absolute URL. The
 * headers in `headers` are signed, so the client must send them exactly.
 */
export function presignAbsoluteUrl(input: {
  method: string
  url: URL
  expiresIn: number
  headers?: Record<string, string>
  date: Date
  config: Pick<S3Config, 'region' | 'accessKeyId' | 'secretAccessKey'>
}): string {
  if (!Number.isInteger(input.expiresIn) || input.expiresIn < 1 || input.expiresIn > MAX_PRESIGN_SECONDS) {
    throw new Error(`Presigned URLs last 1 to ${MAX_PRESIGN_SECONDS} seconds`)
  }
  const day = amzDate(input.date).slice(0, 8)
  const headerNames = ['host', ...Object.keys(input.headers ?? {}).map((n) => n.toLowerCase())].sort()
  const auth: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${input.config.accessKeyId}/${day}/${input.config.region}/s3/aws4_request`],
    ['X-Amz-Date', amzDate(input.date)],
    ['X-Amz-Expires', String(input.expiresIn)],
    ['X-Amz-SignedHeaders', [...new Set(headerNames)].join(';')],
  ]
  const { signature } = signV4({
    method: input.method,
    url: input.url,
    headers: input.headers ?? {},
    query: auth,
    payloadHash: UNSIGNED_PAYLOAD,
    date: input.date,
    config: input.config,
  })
  const query = canonicalQuery([...input.url.searchParams.entries(), ...auth])
  return `${input.url.origin}${input.url.pathname}?${query}&X-Amz-Signature=${signature}`
}

/** Authorization-header signing; returns the headers to send (including the signed ones). */
export function signedHeaders(input: {
  method: string
  url: URL
  headers?: Record<string, string>
  payloadHash?: string
  date: Date
  config: Pick<S3Config, 'region' | 'accessKeyId' | 'secretAccessKey'>
}): Record<string, string> {
  const payloadHash = input.payloadHash ?? EMPTY_SHA256
  const headers: Record<string, string> = {
    ...input.headers,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate(input.date),
  }
  const {
    signature,
    signedHeaders: names,
    credentialScope,
  } = signV4({
    method: input.method,
    url: input.url,
    headers,
    payloadHash,
    date: input.date,
    config: input.config,
  })
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.config.accessKeyId}/${credentialScope}, SignedHeaders=${names}, Signature=${signature}`,
  }
}

function resolve(opts: S3Options) {
  const config = opts.config === undefined ? s3Config() : opts.config
  if (!config) throw new StorageNotConfiguredError()
  return { config, fetch: opts.fetch ?? fetch, now: opts.now ?? (() => new Date()) }
}

/**
 * A presigned URL for one object. For a PUT, `signedHeaders` (for example
 * `{ 'content-type': 'image/png' }`) are part of the signature and must be
 * sent unchanged, or Bunny answers 403 SignatureDoesNotMatch. The payload is
 * not signed (`UNSIGNED-PAYLOAD`), so the size is checked after the upload.
 */
export function presignUrl(
  input: {
    method: 'GET' | 'PUT' | 'HEAD' | 'DELETE'
    key: string
    expiresIn: number
    signedHeaders?: Record<string, string>
    query?: Record<string, string>
  },
  opts: S3Options = {},
): string {
  const { config, now } = resolve(opts)
  const url = objectUrl(input.key, config)
  for (const [k, v] of Object.entries(input.query ?? {})) url.searchParams.append(k, v)
  return presignAbsoluteUrl({
    method: input.method,
    url,
    expiresIn: input.expiresIn,
    headers: input.signedHeaders,
    date: now(),
    config,
  })
}

async function send(
  method: string,
  key: string,
  opts: S3Options,
  extra: Record<string, string> = {},
): Promise<Response> {
  const { config, fetch: doFetch, now } = resolve(opts)
  const url = objectUrl(key, config)
  const headers = signedHeaders({ method, url, headers: extra, date: now(), config })
  return doFetch(url, { method, headers })
}

export interface ObjectInfo {
  size: number
  contentType: string | null
  etag: string | null
}

/** HEAD an object: its size and type, or null when it does not exist. */
export async function headObject(key: string, opts: S3Options = {}): Promise<ObjectInfo | null> {
  const res = await send('HEAD', key, opts)
  if (res.status === 404) return null
  if (!res.ok) throw new StorageApiError(res.status, `Bunny Storage HEAD failed (${res.status})`)
  const length = res.headers.get('content-length')
  if (!length || !/^\d+$/.test(length))
    throw new StorageApiError(res.status, 'Bunny Storage HEAD had no Content-Length')
  return { size: Number(length), contentType: res.headers.get('content-type'), etag: res.headers.get('etag') }
}

/** Bytes `start` to `end` (inclusive) of an object, or null when it does not exist. */
export async function getObjectRange(
  key: string,
  start: number,
  end: number,
  opts: S3Options = {},
): Promise<Uint8Array | null> {
  const res = await send('GET', key, opts, { range: `bytes=${start}-${end}` })
  if (res.status === 404) return null
  // 416: the object is shorter than `start`.
  if (res.status === 416) return new Uint8Array()
  if (!res.ok) throw new StorageApiError(res.status, `Bunny Storage GET failed (${res.status})`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  // A server that ignores Range sends everything; keep only what was asked for.
  return bytes.slice(0, end - start + 1)
}

/**
 * Server-side copy inside the zone (CopyObject). The copy keeps the source's
 * Content-Type. Throws when the source does not exist.
 */
export async function copyObject(sourceKey: string, destKey: string, opts: S3Options = {}): Promise<void> {
  const { config } = resolve(opts)
  const source = `/${uriEncode(config.bucket)}/${encodeKey(sourceKey.replace(/^\/+/, ''))}`
  const res = await send('PUT', destKey, opts, { 'x-amz-copy-source': source })
  if (!res.ok) throw new StorageApiError(res.status, `Bunny Storage copy failed (${res.status})`)
}

/** DELETE an object. One that is already gone is fine. */
export async function deleteObject(key: string, opts: S3Options = {}): Promise<void> {
  const res = await send('DELETE', key, opts)
  if (!res.ok && res.status !== 404) {
    throw new StorageApiError(res.status, `Bunny Storage delete failed (${res.status})`)
  }
}
