const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

/**
 * Text primary key for every table: 21 random base62 characters (~125 bits).
 * Works on the server and in the browser (Web Crypto).
 */
export function createId(size = 21): string {
  // 62 * 4 = 248, so rejecting bytes >= 248 keeps the distribution uniform.
  let id = ''
  while (id.length < size) {
    const bytes = crypto.getRandomValues(new Uint8Array(size * 2))
    for (const byte of bytes) {
      if (byte < 248) id += ALPHABET[byte % 62]
      if (id.length === size) break
    }
  }
  return id
}
