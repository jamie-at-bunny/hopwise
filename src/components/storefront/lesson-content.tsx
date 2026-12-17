import { useMemo, type ReactNode } from 'react'
import { cn } from 'cn'
import {
  parseLessonContent,
  type LessonBlock,
  type LessonInline,
  type LessonListItem,
  type LessonMark,
} from '#/lib/lesson-content'

/**
 * Draws the stored document as React elements (no HTML injection, no editor
 * code), and only the nodes and marks `parseLessonContent` lets through.
 * `.lesson-prose` is the same class the builder's editor uses.
 */
export function LessonContent({ json, className }: { json: string | null; className?: string }) {
  const doc = useMemo(() => parseLessonContent(json), [json])
  if (!doc) return null

  return (
    <section aria-label="Lesson notes" className={cn('lesson-prose max-w-[720px]', className)}>
      {doc.content.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </section>
  )
}

function Block({ block }: { block: LessonBlock }) {
  switch (block.type) {
    case 'paragraph':
      // An empty paragraph is a blank line, as it is in the editor.
      return <p>{block.content?.length ? inline(block.content) : <br />}</p>
    case 'heading':
      // The page already has an h1 (lesson title); notes headings sit below it.
      return block.attrs.level === 2 ? <h2>{inline(block.content)}</h2> : <h3>{inline(block.content)}</h3>
    case 'bulletList':
      return <ul>{items(block.content)}</ul>
    case 'orderedList':
      return <ol start={block.attrs.start}>{items(block.content)}</ol>
    case 'blockquote':
      return (
        <blockquote>
          {block.content.map((b, i) => (
            <Block key={i} block={b} />
          ))}
        </blockquote>
      )
    case 'codeBlock':
      return (
        <pre>
          <code>{(block.content ?? []).map((t) => t.text).join('')}</code>
        </pre>
      )
    case 'horizontalRule':
      return <hr />
  }
}

function items(list: LessonListItem[]): ReactNode {
  return list.map((item, i) => (
    <li key={i}>
      {item.content.map((b, j) => (
        <Block key={j} block={b} />
      ))}
    </li>
  ))
}

function inline(nodes: LessonInline[] | undefined): ReactNode {
  return (nodes ?? []).map((node, i) =>
    node.type === 'hardBreak' ? <br key={i} /> : <Marked key={i} text={node.text} marks={node.marks ?? []} />,
  )
}

function Marked({ text, marks }: { text: string; marks: LessonMark[] }) {
  let out: ReactNode = text
  for (const mark of marks) {
    switch (mark.type) {
      case 'bold':
        out = <strong>{out}</strong>
        break
      case 'italic':
        out = <em>{out}</em>
        break
      case 'underline':
        out = <u>{out}</u>
        break
      case 'strike':
        out = <s>{out}</s>
        break
      case 'code':
        out = <code>{out}</code>
        break
      case 'link':
        out = (
          <a href={mark.attrs.href} target="_blank" rel="noopener noreferrer nofollow">
            {out}
          </a>
        )
        break
    }
  }

  return <>{out}</>
}
