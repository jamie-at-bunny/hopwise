/** Route `head` content for a public storefront page. `canonicalUrl` must be absolute. */
export function storefrontHead(page: {
  title: string
  description?: string | null
  canonicalUrl: string
  siteName: string
  image?: string | null
  type?: 'website' | 'product'
}) {
  const description = page.description?.trim() || undefined
  const meta: Array<Record<string, string>> = [
    { title: page.title },
    { property: 'og:title', content: page.title },
    { property: 'og:type', content: page.type ?? 'website' },
    { property: 'og:url', content: page.canonicalUrl },
    { property: 'og:site_name', content: page.siteName },
    { name: 'twitter:card', content: page.image ? 'summary_large_image' : 'summary' },
  ]
  if (description) {
    meta.push({ name: 'description', content: description }, { property: 'og:description', content: description })
  }
  if (page.image) meta.push({ property: 'og:image', content: page.image })

  return { meta, links: [{ rel: 'canonical', href: page.canonicalUrl }] }
}
