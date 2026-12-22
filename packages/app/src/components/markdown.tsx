import { Drive } from "@ren/schema/drive"
import { Predicate, Record } from "effect"
import { createElement, use, useId, useRef, useState } from "react"
import type { ComponentProps, ContextType, ElementType, ReactNode } from "react"
import GithubSlugger from "github-slugger"
import remarkBreaks from "remark-breaks"
import {
  Streamdown,
  defaultComponents,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  defaultUrlTransform,
  extractTableDataFromElement,
  tableDataToCSV,
  tableDataToMarkdown,
  useIsCodeFenceIncomplete,
  type ExtraProps,
  type MermaidErrorComponentProps,
  type UrlTransform,
} from "streamdown"
import {
  IconAlertOctagon,
  IconAlertTriangle,
  IconBulb,
  IconCheck,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconExternalLink,
  IconInfoCircle,
  IconMaximize,
  IconMessageReport,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconX,
} from "@tabler/icons-react"
import { cn } from "cn"
import { ChatLink } from "@ren/chat/chat-link"
import { Fences } from "@ren/chat/fences"
import type { Mentions } from "@ren/chat/mentions"
import { TexMath } from "@ren/chat/tex-math"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { IconButton } from "@ren/ui/button"
import { Checkbox } from "@ren/ui/checkbox"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
  useHighlightedCode,
} from "@ren/ui/code-block"
import { Dropdown, DropdownMenuGroup, DropdownMenuItem } from "@ren/ui/dropdown-menu"
import type { CatalogApp } from "../lib/apps.js"
import { ReducedMotion } from "../lib/reduced-motion.js"
import { useCopy } from "../lib/use-copy.js"
import { useWhen } from "../lib/use-when.js"
import { VideoUrl } from "../lib/video-url.js"
import { ImageThumbnail } from "./image-set.js"
import { markdownClipboard } from "./markdown-clipboard.js"
import { MarkdownContext, MarkdownLink, sentMentionLinks } from "./markdown-link.js"
import { loadMermaid, useDiagramTheme } from "./mermaid-diagram.js"

const loadMath = () => import("@streamdown/math").then((module) => module.math)
const mathLike = /\$|\\\(|\\\[/u
const fence = /```|~~~/u
type Props<Tag extends ElementType> = ComponentProps<Tag> & ExtraProps
const stringOf = (value: unknown) => (typeof value === "string" ? value : "")

function usePlugin<A>(load: () => Promise<A>, options: { enabled: boolean }) {
  const [value, setValue] = useState<A | null>(null)
  useWhen({ condition: options.enabled, run: () => void load().then(setValue, () => setValue(null)) })
  return value
}

function MermaidError(props: MermaidErrorComponentProps) {
  const incomplete = useIsCodeFenceIncomplete()
  return (
    <div className="my-3 flex flex-col gap-2">
      <p className="text-xs text-destructive">{`Diagram error: ${props.error.split("\n")[0]}`}</p>
      <MarkdownCodeBlock code={props.chart} language="mermaid" incomplete={incomplete} />
    </div>
  )
}

const mermaidOptions = {
  default: { config: { theme: "default" }, errorComponent: MermaidError },
  dark: { config: { theme: "dark" }, errorComponent: MermaidError },
}

function MarkdownCodeBlock(props: { code: string; language: string; incomplete: boolean }) {
  const lines = useHighlightedCode(props.code, props.language)
  return (
    <CodeBlock dir="ltr" className="my-3" data-language={props.language}>
      <CodeBlockHeader>
        <CodeBlockTitle>{props.language || "text"}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={props.code} disabled={props.incomplete} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent className="max-h-96" lines={lines} />
    </CodeBlock>
  )
}

function MarkdownCode(props: Props<"code">) {
  const incomplete = useIsCodeFenceIncomplete()
  if (!incomplete && /language-mermaid(?:\s|$)/u.test(props.className ?? "") && use(MarkdownContext).mermaid)
    return <defaultComponents.code {...props} />
  const language = /language-(\S+)/u.exec(props.className ?? "")?.[1] ?? ""
  return <MarkdownCodeBlock code={stringOf(props.children)} language={language} incomplete={incomplete} />
}

function InlineCode({ node: _node, className: _class, ...props }: Props<"code">) {
  const render = use(MarkdownContext).fileReference
  const code = (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- selecting text is not an action
    <code onDoubleClick={(event) => window.getSelection()?.selectAllChildren(event.currentTarget)} {...props} />
  )
  return render && typeof props.children === "string" ? render(props.children, code) : code
}

function MarkdownVideo(props: Props<"video">) {
  if (typeof props.src !== "string" || !props.src) return null
  // oxlint-disable-next-line jsx-a11y/media-has-caption -- a linked video carries no caption track
  return <video src={props.src} aria-label={props["aria-label"]} {...VideoUrl.player} />
}

function MarkdownImage({ node, src, alt, children }: Props<"img">) {
  const inline = node?.properties["data-gallery"] !== true
  if (node?.tagName === "ren-image") {
    const render = use(MarkdownContext).workspaceImage
    return render ? render(stringOf(node.properties.path), stringOf(children), { inline }) : <span>{children}</span>
  }
  if (typeof src !== "string" || !src) return null
  const name = alt || (inline || src.startsWith("data:") ? "" : (src.split(/[?#]/u)[0]?.split("/").at(-1) ?? ""))
  return <ImageThumbnail src={src} name={name} inline={inline} />
}

function MarkdownDrive({ node, children }: Props<"span">) {
  const render = use(MarkdownContext).driveFile
  return render
    ? render(stringOf(node?.properties.path), children, { image: node?.properties.image === true })
    : children
}

function MarkdownInput(props: Props<"input">) {
  if (props.type !== "checkbox") return null
  return <Checkbox checked={props.checked === true} readOnly className="mr-2 inline-flex align-text-bottom" />
}

function MarkdownTable({ node: _node, className, ...props }: Props<"table">) {
  const streaming = use(MarkdownContext).streaming
  const table = useRef<HTMLTableElement>(null)
  const copy = useCopy()
  const copyAs = (format: typeof tableDataToMarkdown) => {
    if (table.current) copy?.(format(extractTableDataFromElement(table.current)), "Table copied")
  }

  return (
    <div data-slot="markdown-table" className="my-3 min-w-0 text-sm">
      <section
        aria-label="Table"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the table can overflow, so keyboard users need to reach it to scroll
        tabIndex={0}
        className="scroll-fade-x scrollbar-thin overflow-x-auto overscroll-x-contain outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        {/* oxlint-disable-next-line react/forbid-elements -- the scroll area above must own the fade and the focus, and Table from @ren/ui wraps its own scroll container */}
        <table ref={table} className={cn("w-full border-collapse tabular-nums", className)} {...props} />
      </section>
      {copy ? (
        <div
          data-slot="markdown-table-actions"
          className={cn(
            "mt-(--ui-space-2xs) flex justify-end *:transition-opacity *:duration-100 *:ease-out",
            streaming && "invisible",
          )}
          inert={streaming}
        >
          <Dropdown
            trigger={<IconButton icon={IconCopy} aria-label="Copy table" className="text-muted-foreground" />}
            align="end"
            className="w-44"
          >
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => copyAs(tableDataToMarkdown)}>Copy as Markdown</DropdownMenuItem>
              <DropdownMenuItem onClick={() => copyAs(tableDataToCSV)}>Copy as CSV</DropdownMenuItem>
            </DropdownMenuGroup>
          </Dropdown>
        </div>
      ) : null}
    </div>
  )
}

const callouts = new Map(
  Object.entries({
    note: { label: "Note", Icon: IconInfoCircle, tone: "[--callout:var(--link)]" },
    tip: { label: "Tip", Icon: IconBulb, tone: "[--callout:var(--chart-2)]" },
    important: { label: "Important", Icon: IconMessageReport, tone: "[--callout:var(--chart-6)]" },
    warning: { label: "Warning", Icon: IconAlertTriangle, tone: "[--callout:var(--chart-3)]" },
    caution: { label: "Caution", Icon: IconAlertOctagon, tone: "[--callout:var(--destructive)]" },
    insight: { label: "Insight", Icon: IconBulb, tone: "[--callout:var(--ui-accent-text)]" },
  }),
)

function MarkdownBlockquote({ node, ...props }: Props<"blockquote">) {
  const kind = node?.properties["data-callout"]
  const callout = callouts.get(stringOf(kind))
  if (!callout) return <blockquote {...props} />
  return (
    <Alert role="note" aria-label={callout.label} data-callout={kind} className={cn("my-3", callout.tone)}>
      <callout.Icon aria-hidden />
      <AlertTitle>{callout.label}</AlertTitle>
      {node?.children.some((child) => child.type === "element") ? (
        <AlertDescription className="text-foreground">{props.children}</AlertDescription>
      ) : null}
    </Alert>
  )
}

function container(tag: "details" | "summary" | "section", classes: string, marker?: ReactNode) {
  return ({ node: _node, className, children, ...props }: Props<typeof tag>) =>
    createElement(tag, { ...props, className: cn(classes, className) }, marker, children)
}

type MarkdownNode = ChatLink.Node
const textNode = (value: string) => ({ type: "text", value })
const element = (tagName: string, properties: Record<string, unknown>, children: MarkdownNode[]) => ({
  type: "element",
  tagName,
  properties,
  children,
})

function file(node: MarkdownNode, tag: "ren-image" | "ren-drive", path: string) {
  const image = node.tagName === "img"
  if (image) node.children = [textNode(stringOf(node.properties?.alt))]
  node.tagName = tag
  node.properties = { path, image }
}

const localImage = /^(?:\.\/)?(\.ren\/images\/[^?#]+)$/u
const references = (options: { workspace: boolean }) => (tree: MarkdownNode) => {
  const drive: [MarkdownNode, string][] = []
  function resolve(node: MarkdownNode) {
    const image = node.tagName === "img"
    const url = stringOf(node.properties?.[image ? "src" : "href"])
    const path = Drive.linkedPath(url)
    if (path) drive.push([node, path])
    const local = options.workspace && image && localImage.exec(url)?.[1]
    if (local && !local.split("/").includes("..")) file(node, "ren-image", local)
  }
  function visit(node: MarkdownNode): boolean {
    if (node.tagName === "img" || node.tagName === "a") resolve(node)
    let chats = node.value?.includes("ses_") === true
    for (const child of node.children ?? []) if (visit(child)) chats = true
    return chats
  }
  if (visit(tree)) ChatLink.link(tree)
  for (const [node, path] of drive) file(node, "ren-drive", path)
}

function media(children: MarkdownNode[], options: { videos: boolean }) {
  const parts = children.filter((child) => child.type !== "text" || child.value?.trim())
  const only = parts.length === 1 ? parts[0] : undefined
  if (options.videos && only?.tagName === "a") {
    const href = only.properties?.href
    if (!VideoUrl.is(href)) return
    return element("video", { src: href, ariaLabel: textOf(only) }, [])
  }
  if (!parts.length || !parts.every((part) => part.tagName === "img" || part.tagName === "ren-image")) return
  if (parts.length > 1 && !children.some((child) => child.value?.includes("\n"))) return
  for (const image of parts) image.properties = { ...image.properties, "data-gallery": true }
  return element("div", { "data-slot": "media-gallery", "data-count": String(parts.length) }, parts)
}

const imageLine = /^([ \t]*!\[[^\]\n]*\]\([^)\s]+\))[ \t]*\n(?:[ \t]*\n)+(?=[ \t]*!\[[^\]\n]*\]\([^)\s]+\))/gmu

const textOf = (node: MarkdownNode): string =>
  node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(textOf).join("")

const isCode = (node: MarkdownNode | undefined, pattern: RegExp) =>
  node?.tagName === "code" && pattern.test(textOf(node))

const insightOpen = /^★ Insight ─+$/u
const insightClose = /^─+$/u
const calloutMarker = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\r?\n|$)/iu

function callout(block: MarkdownNode, nodes: MarkdownNode[]) {
  const paragraph = nodes.find((child) => child.type === "element")
  if (paragraph?.tagName !== "p") return
  const children = paragraph.children ?? []
  const first = children[0]
  if (first?.type !== "text" || !first.value) return
  const marker = calloutMarker.exec(first.value)
  if (!marker || (!marker[0].endsWith("\n") && children.length !== 1)) return
  first.value = first.value.slice(marker[0].length)
  if (!first.value) children.shift()
  if (!children.length) block.children = nodes.filter((child) => child !== paragraph)
  block.properties = { ...block.properties, "data-callout": String(marker[1]).toLowerCase() }
}

function insightBlock(inline: MarkdownNode[]) {
  if (inline.length < 3 || !isCode(inline[0], insightOpen) || !isCode(inline.at(-1), insightClose)) return
  const body = inline.slice(1, -1)
  const first = body[0]
  if (first?.type === "text") first.value = (first.value ?? "").replace(/^\r?\n/u, "")
  return element("blockquote", { "data-callout": "insight" }, [element("p", {}, body)])
}

const chipClosing = /^[.,;:!?)\]}"'’”…]+/u
const chipOpening = /[([{"'‘“]+$/u

function takeEdge(node: MarkdownNode | undefined, pattern: RegExp) {
  if (node?.type !== "text" || !node.value) return ""
  const match = pattern.exec(node.value)
  if (!match) return ""
  node.value = match.index ? node.value.slice(0, match.index) : node.value.slice(match[0].length)
  return match[0]
}

const wrapChip = (children: MarkdownNode[], index: number, chip: MarkdownNode) => {
  const opening = takeEdge(children[index - 1], chipOpening)
  const closing = takeEdge(children[index + 1], chipClosing)
  if (!opening && !closing) return
  children[index] = element("span", { "data-chip": "", className: ["whitespace-nowrap"] }, [
    textNode(opening),
    chip,
    textNode(closing),
  ])
}

const heading = /^h[1-6]$/u
const chipLink = /^#ren-(?:app|mention):/u

function headingIds(node: MarkdownNode, id: string, slugger: GithubSlugger | undefined) {
  const footnotes = node.properties?.["dataFootnotes"]
  if (!slugger || footnotes === true || footnotes === "") return
  if (node.tagName && heading.test(node.tagName))
    node.properties = { ...node.properties, id: `${id}-${slugger.slug(textOf(node))}` }
  return slugger
}

const formatBlocks = (options: { id: string; videos: boolean }) => (tree: MarkdownNode) => {
  function visit(node: MarkdownNode, headings: GithubSlugger | undefined) {
    if (!node.children) return
    if (node.tagName === "blockquote") callout(node, node.children)
    const slugger = headingIds(node, options.id, headings)
    for (const [index, child] of node.children.entries()) {
      if (child.tagName === "p" && child.children) {
        const block = insightBlock(child.children) ?? media(child.children, options)
        if (block) Object.assign(child, block)
      }
      if (child.tagName === "a" && chipLink.test(String(child.properties?.href))) wrapChip(node.children, index, child)
      visit(child, slugger)
    }
  }
  visit(tree, new GithubSlugger())
}

const withRenUrls = (schema: unknown) => {
  if (!Predicate.isObject(schema) || !Predicate.isObject(schema.protocols)) return schema
  const protocols = schema.protocols
  const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
  const src = [...list(protocols.src), "data", "drive"]
  const href = [...list(protocols.href), "drive"]
  return { ...schema, protocols: { ...protocols, src, href } }
}
type Plugin = (typeof defaultRehypePlugins)[string]
const rehypePlugins = (options: { workspace: boolean }) =>
  Object.entries(defaultRehypePlugins).flatMap(([name, plugin]): Plugin[] => {
    if (name === "sanitize" && Array.isArray(plugin)) return [[plugin[0], withRenUrls(plugin[1])]]
    if (name === "harden") return [[references, options], plugin]
    return [plugin]
  })
const workspacePlugins = rehypePlugins({ workspace: true })
const basePlugins = rehypePlugins({ workspace: false })
const userPlugins = basePlugins.filter((plugin) => plugin !== defaultRehypePlugins.raw)
const remarkPlugins = Object.values(defaultRemarkPlugins)
const userRemarkPlugins = [...remarkPlugins, remarkBreaks]

const urlTransform: UrlTransform = (url, key, node) =>
  key === "src" && node.tagName === "img" && url.startsWith("data:image/") ? url : defaultUrlTransform(url, key, node)

const components = {
  a: MarkdownLink,
  blockquote: MarkdownBlockquote,
  code: MarkdownCode,
  details: container("details", "group/details my-2 [&>:not(summary)]:mt-1 [&>:not(summary)]:ml-5.5"),
  img: MarkdownImage,
  inlineCode: InlineCode,
  input: MarkdownInput,
  "ren-drive": MarkdownDrive,
  "ren-image": MarkdownImage,
  section: container(
    "section",
    "data-footnotes:mt-4 data-footnotes:border-t data-footnotes:pt-3 data-footnotes:text-[87.5%] data-footnotes:text-muted-foreground",
  ),
  summary: container(
    "summary",
    "flex cursor-pointer list-none items-center gap-1.5 font-medium select-none marker:content-none [&::-webkit-details-marker]:hidden",
    <IconChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out group-open/details:rotate-90 motion-reduce:transition-none" />,
  ),
  table: MarkdownTable,
  video: MarkdownVideo,
}

const streamdownIcons = Record.map(
  {
    CheckIcon: IconCheck,
    CopyIcon: IconCopy,
    DownloadIcon: IconDownload,
    ExternalLinkIcon: IconExternalLink,
    Maximize2Icon: IconMaximize,
    RotateCcwIcon: IconRefresh,
    XIcon: IconX,
    ZoomInIcon: IconPlus,
    ZoomOutIcon: IconMinus,
  },
  (Icon) => (props: { size?: number; className?: string | undefined }) => (
    <Icon size={props.size ?? 16} className={props.className} />
  ),
)

const controls = { code: false, table: false, mermaid: true } as const

const streamAnimation = { animation: "fadeIn", duration: 180, easing: "ease-out", sep: "word" } as const

const linkSafety = { enabled: false } as const

const noApps: ReadonlyArray<CatalogApp> = []

type Renderers = Pick<ContextType<typeof MarkdownContext>, "workspaceImage" | "fileReference" | "driveFile">

export function Markdown(
  props: Renderers & {
    children: string
    streaming?: boolean | undefined
    source?: "user" | undefined
    className?: string | undefined
    apps?: ReadonlyArray<CatalogApp> | undefined
    mentioned?: ReadonlyArray<Mentions.Item> | undefined
    videos?: boolean | undefined
  },
) {
  const id = useId()
  const apps = props.apps ?? noApps
  const text = TexMath.rewrite(props.children)
  const parts = fence.test(text) ? Fences.split(text) : [{ text, code: false, closed: false, info: "" }]
  const wantsMermaid = parts.some((part) => part.closed && part.info === "mermaid")
  const math = usePlugin(loadMath, { enabled: mathLike.test(text) })
  const mermaid = usePlugin(loadMermaid, { enabled: wantsMermaid })
  const theme = useDiagramTheme(wantsMermaid)
  const user = props.source === "user"
  const reduced = ReducedMotion.useReduced()
  // oxlint-disable-next-line ren/no-comments -- Streamdown re-renders every block of a message when these change identity, which on each streamed chunk made every finished block and earlier message render again.
  const base = props.workspaceImage ? workspacePlugins : basePlugins
  const rehype: Plugin[] = [
    ...(user ? userPlugins : base),
    [formatBlocks, { id, videos: !user && props.videos === true }],
  ]
  const plugins = { ...(math && { math }), ...(mermaid && { mermaid }) }
  const remarkRehypeOptions = { clobberPrefix: `${id}-` }
  const streaming = props.streaming === true
  const { workspaceImage, fileReference, driveFile } = props
  const context = { apps, streaming, mermaid: mermaid !== null, workspaceImage, fileReference, driveFile }
  const prose = (value: string) => sentMentionLinks(value, apps, props.mentioned).replaceAll(imageLine, "$1\n")
  const content = parts.map((part) => (part.code ? part.text : prose(part.text))).join("\n")
  return (
    <MarkdownContext value={context}>
      <div
        data-slot="markdown"
        data-markdown={id}
        data-streaming={streaming ? "" : undefined}
        className={cn("min-w-0 text-sm/relaxed", props.className)}
        onCopy={(event) => {
          const selection = window.getSelection()
          if (!selection?.rangeCount) return
          const copied = markdownClipboard(event.currentTarget, selection.getRangeAt(0))
          if (!copied) return
          event.preventDefault()
          event.clipboardData.setData("text/plain", copied.text)
          event.clipboardData.setData("text/html", copied.html)
        }}
      >
        <Streamdown
          dir="auto"
          controls={controls}
          urlTransform={urlTransform}
          rehypePlugins={rehype}
          remarkPlugins={user ? userRemarkPlugins : remarkPlugins}
          components={components}
          isAnimating={streaming}
          animated={user || reduced ? false : streamAnimation}
          remarkRehypeOptions={remarkRehypeOptions}
          plugins={plugins}
          mermaid={mermaidOptions[theme]}
          linkSafety={linkSafety}
          icons={streamdownIcons}
        >
          {content}
        </Streamdown>
      </div>
    </MarkdownContext>
  )
}
