import { EditorContent, useEditor, useEditorState, type Editor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {
  Bold,
  Code,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Redo2,
  SquareCode,
  Strikethrough,
  TextQuote,
  Underline,
  Undo2,
  type LucideIcon,
} from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Button, Input } from '#/components/ui'
import { cn } from 'cn'
import { LESSON_HEADING_LEVELS, parseLessonContent, safeLinkHref } from '#/lib/lesson-content'

/**
 * The Tiptap editor for lesson notes. Its extensions match the allow-list in
 * #/lib/lesson-content: add a node or mark there (and to the storefront
 * renderer) before turning it on here, or the server drops it on save.
 *
 * Uncontrolled: `initial` is read once, so render it with a `key` per lesson.
 */
export function RichTextEditor({
  initial,
  onChange,
  onBlur,
  labelledBy,
  invalid,
}: {
  /** Stored JSON string, or null for an empty editor. */
  initial: string | null
  /** The document after each edit. Serialise it when saving. */
  onChange: (doc: JSONContent) => void
  onBlur?: () => void
  labelledBy: string
  invalid?: boolean
}) {
  const editor = useEditor({
    // The builder renders on the server first; the editor mounts in the browser.
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [...LESSON_HEADING_LEVELS] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          protocols: ['http', 'https', 'mailto'],
          HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
        },
      }),
    ],
    content: parseLessonContent(initial) ?? '',
    editorProps: {
      attributes: {
        class: 'lesson-prose',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': labelledBy,
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getJSON()),
    onBlur: () => onBlur?.(),
  })

  return (
    <div
      className={cn(
        'rounded-md border bg-white transition-colors focus-within:border-brand focus-within:outline-2 focus-within:outline-brand/25',
        invalid ? 'border-danger' : 'border-line-strong',
      )}
    >
      {editor ? <Toolbar editor={editor} /> : <div className="h-[53px] border-b border-line-soft" />}
      {/* Reserve the editor's height before it mounts, so the page does not jump. */}
      {editor ? <EditorContent editor={editor} /> : <div className="min-h-[220px]" />}
    </div>
  )
}

function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bulletList: e.isActive('bulletList'),
      orderedList: e.isActive('orderedList'),
      blockquote: e.isActive('blockquote'),
      codeBlock: e.isActive('codeBlock'),
      link: e.isActive('link'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  })
  const [linkOpen, setLinkOpen] = useState(false)
  const chain = () => editor.chain().focus()

  return (
    <div className="border-b border-line-soft">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 p-1.5">
        <Tool icon={Bold} label="Bold" active={state.bold} onClick={() => chain().toggleBold().run()} />
        <Tool icon={Italic} label="Italic" active={state.italic} onClick={() => chain().toggleItalic().run()} />
        <Tool
          icon={Underline}
          label="Underline"
          active={state.underline}
          onClick={() => chain().toggleUnderline().run()}
        />
        <Tool
          icon={Strikethrough}
          label="Strikethrough"
          active={state.strike}
          onClick={() => chain().toggleStrike().run()}
        />
        <Tool icon={Code} label="Inline code" active={state.code} onClick={() => chain().toggleCode().run()} />
        <Divider />
        <Tool
          icon={Heading2}
          label="Heading"
          active={state.h2}
          onClick={() => chain().toggleHeading({ level: 2 }).run()}
        />
        <Tool
          icon={Heading3}
          label="Subheading"
          active={state.h3}
          onClick={() => chain().toggleHeading({ level: 3 }).run()}
        />
        <Divider />
        <Tool
          icon={List}
          label="Bulleted list"
          active={state.bulletList}
          onClick={() => chain().toggleBulletList().run()}
        />
        <Tool
          icon={ListOrdered}
          label="Numbered list"
          active={state.orderedList}
          onClick={() => chain().toggleOrderedList().run()}
        />
        <Tool
          icon={TextQuote}
          label="Quote"
          active={state.blockquote}
          onClick={() => chain().toggleBlockquote().run()}
        />
        <Tool
          icon={SquareCode}
          label="Code block"
          active={state.codeBlock}
          onClick={() => chain().toggleCodeBlock().run()}
        />
        <Tool icon={Minus} label="Divider" onClick={() => chain().setHorizontalRule().run()} />
        <Divider />
        <Tool
          icon={Link2}
          label={state.link ? 'Edit link' : 'Add link'}
          active={state.link || linkOpen}
          expanded={linkOpen}
          onClick={() => setLinkOpen((open) => !open)}
        />
        <Divider />
        <Tool icon={Undo2} label="Undo" disabled={!state.canUndo} onClick={() => chain().undo().run()} />
        <Tool icon={Redo2} label="Redo" disabled={!state.canRedo} onClick={() => chain().redo().run()} />
      </div>
      {linkOpen ? <LinkForm editor={editor} onDone={() => setLinkOpen(false)} /> : null}
    </div>
  )
}

function LinkForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const inputId = useId()
  const current = editor.getAttributes('link').href
  const [value, setValue] = useState(typeof current === 'string' ? current : '')
  const [error, setError] = useState<string | null>(null)
  const linked = editor.isActive('link')

  function apply(e: FormEvent) {
    // The builder page may wrap this in a form of its own.
    e.preventDefault()
    e.stopPropagation()
    const href = safeLinkHref(value)
    if (!href) {
      setError('Enter a web address, such as https://example.com, or a mailto: link.')
      return
    }
    const chain = editor.chain().focus()
    if (editor.state.selection.empty && !linked) {
      // Nothing selected: put the address in as the link text, and stop the
      // link there so what is typed next is plain text.
      chain
        .insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] })
        .unsetMark('link')
        .run()
    } else {
      chain.extendMarkRange('link').setLink({ href }).run()
    }
    onDone()
  }

  return (
    <form onSubmit={apply} className="flex flex-col gap-1.5 border-t border-line-soft px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          Link address
        </label>
        <Input
          id={inputId}
          autoFocus
          type="text"
          inputMode="url"
          placeholder="https://example.com"
          value={value}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setValue(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              editor.commands.focus()
              onDone()
            }
          }}
          className="min-h-10 min-w-[200px] flex-1"
        />
        <Button type="submit" size="sm">
          {linked ? 'Update link' : 'Add link'}
        </Button>
        {linked ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              editor.chain().focus().extendMarkRange('link').unsetLink().run()
              onDone()
            }}
          >
            Remove link
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="m-0 text-[13px] font-medium text-danger">
          {error}
        </p>
      ) : null}
    </form>
  )
}

function Divider() {
  return <span aria-hidden="true" className="mx-1 h-6 w-px bg-line" />
}

function Tool({
  icon: Icon,
  label,
  active,
  expanded,
  disabled,
  onClick,
}: {
  icon: LucideIcon
  label: string
  active?: boolean
  expanded?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active === undefined ? undefined : active}
      aria-expanded={expanded}
      disabled={disabled}
      // Keep the text selection while the button is pressed.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        'flex size-10 items-center justify-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-surface hover:text-ink',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground',
        active && 'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground',
      )}
    >
      <Icon className="size-[18px]" aria-hidden="true" />
    </button>
  )
}
