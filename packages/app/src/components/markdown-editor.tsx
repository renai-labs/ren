import { ActionForm } from "./action-form.js"
import { useRef, useState, type MouseEvent, type ReactNode } from "react"
import { Drive } from "@ren/schema/drive"
import { Button } from "@ren/ui/button"
import { Input } from "@ren/ui/input"
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  type Editor,
  type ReactNodeViewProps,
} from "@tiptap/react"
import { StarterKit } from "@tiptap/starter-kit"
import { Markdown } from "@tiptap/markdown"
import { Placeholder } from "@tiptap/extensions"
import { Image } from "@tiptap/extension-image"
import { TaskItem, TaskList } from "@tiptap/extension-list"
import { TableKit } from "@tiptap/extension-table"
import type { EditorState } from "@tiptap/pm/state"
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view"
import { cn } from "cn"
import { RouterContext } from "../lib/router-context.js"
import { DriveImage, useOpenDriveFile } from "./drive-file.js"
import { VideoUrl } from "../lib/video-url.js"

export interface Attached {
  readonly name: string
  readonly link: string
  readonly image: boolean
}

export type Upload = (files: ReadonlyArray<File>) => Promise<ReadonlyArray<Attached | undefined>>

const textOf = (value: unknown) => (typeof value === "string" ? value : "")

function EditorImage(props: ReactNodeViewProps) {
  const src = textOf(props.node.attrs["src"])
  const alt = textOf(props.node.attrs["alt"])
  const path = Drive.linkedPath(src)
  return (
    <NodeViewWrapper className="w-fit max-w-full">
      {path ? <DriveImage path={path} alt={alt} /> : <img src={src} alt={alt} className="max-w-full" />}
    </NodeViewWrapper>
  )
}

function decorations(state: EditorState) {
  const widgets: Decoration[] = []
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return true
    const parts = node.content.content.filter((child) => !child.isText || child.text?.trim())
    const link = parts.length === 1 ? parts[0] : undefined
    const href: unknown = link?.marks.find((mark) => mark.type.name === "link")?.attrs["href"]
    if (VideoUrl.is(href))
      widgets.push(
        Decoration.widget(pos + node.nodeSize, () => VideoUrl.preview(href, link?.text ?? href), {
          key: `video:${href}`,
          side: 1,
          ignoreSelection: true,
          stopEvent: () => true,
        }),
      )
    return false
  })
  return DecorationSet.create(state.doc, widgets)
}

const Media = Image.extend({ addNodeView: () => ReactNodeViewRenderer(EditorImage) })

const prose = cn(
  // oxlint-disable-next-line ren/require-companion-class -- the editor edits in place like Linear: the caret shows focus, a ring would box the text
  "text-md/7 [&_.tiptap]:outline-none",
  "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
  "[&_:is(h1,h2)]:mb-2 [&_:is(h1,h2)]:font-semibold [&_h1]:mt-6 [&_h1]:text-lg [&_h2]:mt-5 [&_h2]:text-base [&_h3]:mt-4 [&_h3]:mb-1 [&_h3]:font-medium",
  "[&_:is(ul,ol)]:my-2 [&_:is(ul,ol)]:pl-6 [&_li]:my-1 [&_li::marker]:text-muted-foreground [&_li>p]:my-0 [&_ol]:list-decimal [&_ul]:list-disc",
  "[&_a]:cursor-pointer [&_a]:underline [&_a]:decoration-muted-foreground [&_a]:underline-offset-3 [&_a:hover]:decoration-foreground",
  "[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-sm",
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:overscroll-contain [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
  "[&_hr]:my-4",
  "[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:pl-0 [&_ul[data-type=taskList]_li]:flex [&_ul[data-type=taskList]_li]:gap-2 [&_ul[data-type=taskList]_li>div]:min-w-0 [&_ul[data-type=taskList]_li>div]:flex-1",
  "[&_.tableWrapper]:my-3 [&_.tableWrapper]:overflow-x-auto [&_.tableWrapper]:overscroll-x-contain [&_:is(td,th)]:border [&_:is(td,th)]:px-2 [&_:is(td,th)]:py-1 [&_table]:w-full [&_table]:border-collapse [&_th]:text-left [&_th]:font-medium",
  "[&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-muted-foreground [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
)

const markdownOf = (editor: Editor) => editor.getMarkdown().replace(/\n+$/u, "")

const linkNode = (schema: EditorState["schema"], href: string, label = href) =>
  schema.text(label, [schema.mark("link", { href })])

function LinkField({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const close = (href?: string) => {
    if (href) {
      const chain = editor.chain().focus()
      if (editor.state.selection.empty) chain.insertContent(linkNode(editor.schema, href)).run()
      else chain.extendMarkRange("link").setLink({ href }).run()
    }
    onClose()
    if (!href) editor.commands.focus()
  }
  return (
    <ActionForm className="mt-2 flex items-center gap-2" onSubmit={(_, read) => close(read("href"))}>
      <Input
        ref={(node) => node?.focus()}
        name="href"
        type="url"
        aria-label="Link address"
        placeholder="https://example.com"
        className="h-8"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          event.preventDefault()
          event.stopPropagation()
          close()
        }}
      />
      <Button type="submit" size="sm">
        Add link
      </Button>
    </ActionForm>
  )
}

export function MarkdownEditor(props: {
  value: string
  label: string
  placeholder: string
  editable?: boolean
  className?: string
  media?: Upload | undefined
  onChange?: (markdown: string) => void
  onCommit?: (markdown: string) => void
  footer?: (attach: (files: ReadonlyArray<File>) => void) => ReactNode
}) {
  const { platform } = RouterContext.useRouterContext()
  const open = useOpenDriveFile()
  const editable = props.editable ?? true
  const baseline = useRef("")
  const [linking, setLinking] = useState(false)
  const upload = props.media
  const insert = (view: EditorView, files: ReadonlyArray<File> | FileList | undefined, drop?: DragEvent) => {
    if (!upload || !files?.length) return false
    drop?.preventDefault()
    const at = drop && view.posAtCoords({ left: drop.clientX, top: drop.clientY })?.pos
    void upload([...files]).then((results) => {
      if (view.isDestroyed) return
      const state = view.state
      const schema = state.schema
      const nodes = results.flatMap((file) => {
        if (!file) return []
        if (file.image) return schema.node("image", { src: file.link, alt: file.name })
        return linkNode(schema, file.link, file.name)
      })
      if (nodes.length)
        view.dispatch(state.tr.insert(Math.min(at ?? state.selection.to, state.doc.content.size), nodes))
    })
    return true
  }
  const follow = (event: MouseEvent) => {
    const link = event.target instanceof Element && event.target.closest("a")
    if (!link) return
    event.preventDefault()
    if (event.type !== "click") return
    const path = Drive.linkedPath(link.getAttribute("href") ?? "")
    if (path) open(path)
    else platform.openExternal(link.href)
  }
  const commit = (next: string) => {
    if (next === baseline.current) return
    baseline.current = next
    props.onCommit?.(next)
  }
  // oxlint-disable-next-line ren/no-comments -- Tiptap reconfigures the editor whenever these change identity, which on every render of a form around it (each keystroke in a title) cost a full editor update.
  const extensions = [
    StarterKit.configure({
      link: {
        openOnClick: false,
        autolink: true,
        protocols: ["drive", "blob"],
        HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
      },
    }),
    Media,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit,
    Markdown,
    Placeholder.configure({ placeholder: props.placeholder }),
  ]
  const editorProps = {
    decorations,
    attributes: { "aria-label": props.label },
    handlePaste: (view: EditorView, event: ClipboardEvent) => insert(view, event.clipboardData?.files),
    handleDrop: (view: EditorView, event: DragEvent) => insert(view, event.dataTransfer?.files, event),
  }
  const editor = useEditor({
    extensions,
    content: props.value,
    contentType: "markdown",
    editable,
    editorProps,
    onCreate: (event) => {
      baseline.current = markdownOf(event.editor)
    },
    onUpdate: (event) => {
      if (!props.onChange && event.editor.isFocused) return
      const next = markdownOf(event.editor)
      props.onChange?.(next)
      if (!event.editor.isFocused) commit(next)
    },
    onBlur: (event) => commit(markdownOf(event.editor)),
  })
  return (
    <>
      <EditorContent
        editor={editor}
        className={cn(prose, editable && "cursor-text", props.className)}
        onMouseDownCapture={follow}
        onClickCapture={follow}
        onKeyDown={(event) => {
          if (editable && event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            event.stopPropagation()
            setLinking(true)
            return
          }
          if (event.key !== "Escape") return
          editor.commands.setContent(props.value, { contentType: "markdown" })
          editor.commands.blur()
        }}
      />
      {linking ? <LinkField editor={editor} onClose={() => setLinking(false)} /> : null}
      {props.footer?.((files) => insert(editor.view, files))}
    </>
  )
}
