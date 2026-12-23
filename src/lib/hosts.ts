/** Lowercase, strip a trailing dot and the default port for the scheme. */
export function normalizeHost(host: string, protocol?: string): string {
  let h = host.trim().toLowerCase().replace(/\.$/, '')
  if (protocol === 'https:' && h.endsWith(':443')) h = h.slice(0, -4)
  if (protocol === 'http:' && h.endsWith(':80')) h = h.slice(0, -3)
  return h
}

/** `http` for localhost-style hosts, `https` everywhere else. */
export function protocolForHost(host: string): 'http' | 'https' {
  const hostname = host.replace(/:\d+$/, '')
  return hostname === 'localhost' || hostname.endsWith('.localhost') || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
    ? 'http'
    : 'https'
}

/** A developer's own machine: `localhost`, `*.localhost` or a loopback address. */
export function isLocalhostHost(host: string): boolean {
  const hostname = normalizeHost(host).replace(/:\d+$/, '')
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname) ||
    hostname === '[::1]'
  )
}

/** Only same-site relative paths are allowed as post-sign-in redirects. */
export function safeRedirectPath(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string') return fallback
  // Must be a plain absolute path. Reject protocol-relative (`//`,`/\`),
  // backslashes, a leading `/.` (e.g. `/.//host`) and any control character,
  // so the result can only resolve to a path on this origin.
  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.startsWith('/\\') ||
    value.startsWith('/.') ||
    value.includes('\\') ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters (incl. tab/newline) is the point
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return fallback
  }
  return value
}

export function publicPathOf(location: { publicHref: string }): string {
  const u = new URL(location.publicHref, 'http://public.invalid')
  return u.pathname + u.search + u.hash
}
