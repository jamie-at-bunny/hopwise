/**
 * Lesson notes: the rich text under a lesson's video. Written with Tiptap in
 * the course builder, stored as a JSON string in `lessons.content`, and
 * drawn on the storefront by a small renderer of its own
 * (#/components/storefront/lesson-content), so the storefront never loads
 * the editor and never injects HTML.
 *
 * Everything that reads or writes notes goes through `sanitizeLessonContent`,
 * which keeps only the nodes, marks and attributes listed here. Anything
 * else a client sends is dropped, and the result always fits the editor's
 * schema.
 */

export type LessonMark =
  { type: 'bold' | 'italic' | 'underline' | 'strike' | 'code' } | { type: 'link'; attrs: { href: string } }

export type LessonInline = { type: 'text'; text: string; marks?: LessonMark[] } | { type: 'hardBreak' }

export type LessonBlock =
  | { type: 'paragraph'; content?: LessonInline[] }
  | { type: 'heading'; attrs: { level: 2 | 3 }; content?: LessonInline[] }
  | { type: 'bulletList'; content: LessonListItem[] }
  | { type: 'orderedList'; attrs: { start: number }; content: LessonListItem[] }
  | { type: 'blockquote'; content: LessonBlock[] }
  | { type: 'codeBlock'; content?: Array<{ type: 'text'; text: string }> }
  | { type: 'horizontalRule' }

export interface LessonListItem {
  type: 'listItem'
  content: LessonBlock[]
}

interface LessonDoc {
  type: 'doc'
  content: LessonBlock[]
}

/** Longest stored JSON string. Roughly 30,000 words of plain prose. */
export const LESSON_CONTENT_MAX_CHARS = 200_000
export const LESSON_HEADING_LEVELS = [2, 3] as const

const MAX_DEPTH = 12
const MAX_NODES = 10_000
const MAX_HREF = 2_000
const SIMPLE_MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code'])

type Raw = Record<string, unknown>

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function children(node: Raw): unknown[] {
  return Array.isArray(node.content) ? node.content : []
}

/**
 * A link target people can safely follow: http, https or mailto. Bare
 * domains ("example.com/page") get https. Anything else is null.
 */
export function safeLinkHref(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let href = value.trim()
  if (!href || href.length > MAX_HREF) return null
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    if (href.startsWith('/') || href.startsWith('#') || /\s/.test(href) || !href.includes('.')) return null
    href = `https://${href}`
  }
  try {
    const url = new URL(href)
    return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:' ? href : null
  } catch {
    return null
  }
}

function sanitizeMarks(value: unknown): LessonMark[] {
  if (!Array.isArray(value)) return []
  const marks: LessonMark[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.type !== 'string' || seen.has(raw.type)) continue
    if (SIMPLE_MARKS.has(raw.type)) {
      seen.add(raw.type)
      marks.push({ type: raw.type as 'bold' })
    } else if (raw.type === 'link') {
      const href = safeLinkHref(isRecord(raw.attrs) ? raw.attrs.href : null)
      if (!href) continue
      seen.add('link')
      marks.push({ type: 'link', attrs: { href } })
    }
  }
  // Inline code carries no other formatting in the editor's schema.
  return seen.has('code') ? [{ type: 'code' }] : marks
}

class Budget {
  nodes = 0
  spend(): boolean {
    this.nodes += 1
    return this.nodes <= MAX_NODES
  }
}

function sanitizeInline(nodes: unknown[], budget: Budget): LessonInline[] {
  const out: LessonInline[] = []
  for (const raw of nodes) {
    if (!isRecord(raw) || !budget.spend()) continue
    if (raw.type === 'text' && typeof raw.text === 'string' && raw.text.length > 0) {
      const marks = sanitizeMarks(raw.marks)
      out.push(marks.length > 0 ? { type: 'text', text: raw.text, marks } : { type: 'text', text: raw.text })
    } else if (raw.type === 'hardBreak') {
      out.push({ type: 'hardBreak' })
    }
  }
  return out
}

function withInline<T extends object>(node: T, inline: LessonInline[]): T & { content?: LessonInline[] } {
  return inline.length > 0 ? { ...node, content: inline } : node
}

function sanitizeListItems(nodes: unknown[], depth: number, budget: Budget): LessonListItem[] {
  const items: LessonListItem[] = []
  for (const raw of nodes) {
    if (!isRecord(raw) || raw.type !== 'listItem' || !budget.spend()) continue
    const blocks = sanitizeBlocks(children(raw), depth + 1, budget)
    // The schema wants every list item to open with a paragraph.
    if (blocks[0]?.type !== 'paragraph') blocks.unshift({ type: 'paragraph' })
    items.push({ type: 'listItem', content: blocks })
  }
  return items
}

function sanitizeBlocks(nodes: unknown[], depth: number, budget: Budget): LessonBlock[] {
  if (depth > MAX_DEPTH) return []
  const out: LessonBlock[] = []
  for (const raw of nodes) {
    if (!isRecord(raw) || !budget.spend()) continue
    switch (raw.type) {
      case 'paragraph':
        out.push(withInline({ type: 'paragraph' as const }, sanitizeInline(children(raw), budget)))
        break
      case 'heading': {
        const level = isRecord(raw.attrs) && raw.attrs.level === 3 ? 3 : 2
        out.push(
          withInline(
            { type: 'heading' as const, attrs: { level } as { level: 2 | 3 } },
            sanitizeInline(children(raw), budget),
          ),
        )
        break
      }
      case 'bulletList': {
        const items = sanitizeListItems(children(raw), depth, budget)
        if (items.length > 0) out.push({ type: 'bulletList', content: items })
        break
      }
      case 'orderedList': {
        const items = sanitizeListItems(children(raw), depth, budget)
        const start = isRecord(raw.attrs) ? raw.attrs.start : null
        const from = typeof start === 'number' && Number.isInteger(start) && start >= 1 && start <= 9999 ? start : 1
        if (items.length > 0) out.push({ type: 'orderedList', attrs: { start: from }, content: items })
        break
      }
      case 'blockquote': {
        const blocks = sanitizeBlocks(children(raw), depth + 1, budget)
        if (blocks.length > 0) out.push({ type: 'blockquote', content: blocks })
        break
      }
      case 'codeBlock': {
        const text = children(raw)
          .map((c) => (isRecord(c) && c.type === 'text' && typeof c.text === 'string' ? c.text : ''))
          .join('')
        out.push(text ? { type: 'codeBlock', content: [{ type: 'text', text }] } : { type: 'codeBlock' })
        break
      }
      case 'horizontalRule':
        out.push({ type: 'horizontalRule' })
        break
      default:
        break
    }
  }
  return out
}

function blockHasSubstance(block: LessonBlock | LessonListItem): boolean {
  switch (block.type) {
    case 'horizontalRule':
      return true
    case 'paragraph':
    case 'heading':
      return (block.content ?? []).some((n) => n.type === 'text' && n.text.trim().length > 0)
    case 'codeBlock':
      return (block.content ?? []).some((n) => n.text.trim().length > 0)
    default:
      return block.content.some(blockHasSubstance)
  }
}

/**
 * The allow-listed version of a Tiptap document, or null when the input is
 * not a document or has nothing to show (only empty paragraphs, say).
 */
export function sanitizeLessonContent(input: unknown): LessonDoc | null {
  if (!isRecord(input) || input.type !== 'doc') return null
  const content = sanitizeBlocks(children(input), 0, new Budget())
  // The editor keeps an empty paragraph at the end to type into; it is not content.
  while (content.at(-1)?.type === 'paragraph' && !blockHasSubstance(content.at(-1)!)) content.pop()
  return content.some(blockHasSubstance) ? { type: 'doc', content } : null
}

/** Reads a stored `lessons.content` string. Null for none, empty or unreadable. */
export function parseLessonContent(json: string | null | undefined): LessonDoc | null {
  if (!json) return null
  try {
    return sanitizeLessonContent(JSON.parse(json))
  } catch {
    return null
  }
}
