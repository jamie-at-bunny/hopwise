import { describe, expect, it } from 'vitest'
import { safeLinkHref, sanitizeLessonContent } from '#/lib/lesson-content'

const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) })
const p = (...content: unknown[]) => ({ type: 'paragraph', content })

describe('lesson notes', () => {
  it('keeps the allow-listed nodes and marks', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Setup')] },
        p(
          text('Read '),
          text('the docs', [{ type: 'link', attrs: { href: 'https://example.com/docs', target: '_blank' } }]),
        ),
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [{ type: 'listItem', content: [p(text('Install', [{ type: 'bold' }]))] }],
        },
        { type: 'codeBlock', attrs: { language: 'ts' }, content: [text('const a = 1')] },
        { type: 'horizontalRule' },
      ],
    }
    expect(sanitizeLessonContent(doc)).toEqual({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Setup')] },
        p(text('Read '), text('the docs', [{ type: 'link', attrs: { href: 'https://example.com/docs' } }])),
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [{ type: 'listItem', content: [p(text('Install', [{ type: 'bold' }]))] }],
        },
        { type: 'codeBlock', content: [text('const a = 1')] },
        { type: 'horizontalRule' },
      ],
    })
  })

  it('drops unknown nodes, unknown marks, unsafe links and stray attributes', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: 'https://example.com/x.png' } },
        { type: 'iframe', attrs: { src: 'https://example.com' } },
        { type: 'heading', attrs: { level: 1, style: 'color:red' }, content: [text('Big')] },
        p(
          text('click', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
          text('me', [{ type: 'textStyle', attrs: { color: 'red' } }, { type: 'italic' }]),
          { type: 'mention', attrs: { id: 'x' } },
        ),
        { type: 'bulletList', content: [] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'codeBlock', content: [text('x')] }] }] },
      ],
    }
    expect(sanitizeLessonContent(doc)).toEqual({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Big')] },
        p(text('click'), text('me', [{ type: 'italic' }])),
        // A list item always opens with a paragraph, as the editor's schema needs.
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph' }, { type: 'codeBlock', content: [text('x')] }] },
          ],
        },
      ],
    })
  })

  it('only lets http, https and mailto links through', () => {
    expect(safeLinkHref(' https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1')
    expect(safeLinkHref('example.com/page')).toBe('https://example.com/page')
    expect(safeLinkHref('mailto:hi@example.com')).toBe('mailto:hi@example.com')
    for (const bad of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,x',
      'vbscript:x',
      '/relative',
      'not a url',
      '',
      42,
    ]) {
      expect(safeLinkHref(bad)).toBeNull()
    }
  })
})
