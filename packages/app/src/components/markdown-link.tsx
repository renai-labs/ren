import { createContext, isValidElement, use, useState, type ComponentProps, type ReactNode } from "react"
import { IconCopy, IconExternalLink, IconLink } from "@tabler/icons-react"
import { Option } from "effect"
import type { ExtraProps } from "streamdown"
import { cn } from "cn"
import { ChatLink } from "@ren/chat/chat-link"
import { Mentions } from "@ren/chat/mentions"
import { AppMention, mentionLinks } from "@ren/ui/app-mention"
import { ContextMenu, ContextMenuContent, contextAction, ContextMenuTrigger } from "@ren/ui/context-menu"
import { Link } from "@ren/ui/link"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { PublicHost } from "@ren/util/public-host"
import type { CatalogApp } from "../lib/apps.js"
import { useCopy } from "../lib/use-copy.js"
import { GitHubMark, GoogleMark, LinearMark, NotionMark, SlackMark } from "../icons/brands.js"
import { IconWorld } from "@ren/ui/heroicons"
import { Logomark } from "../icons/logomark.js"
import { Platform } from "../platform/platform.js"
import { ChatChip } from "./chat-chip.js"
import { AgentIcon, RepositoryIcon, SkillIcon, TaskIcon } from "./mention-icon.js"

const appLink = "#ren-app:"
const mentionLink = "#ren-mention:"
const decode = Option.liftThrowable(decodeURIComponent)
const decoded = (text: string) => Option.getOrElse(decode(text), () => text)

const linkOf = (item: Mentions.Item, text: string) =>
  `[${item.label.replaceAll(/[[\]\\]/gu, "\\$&")}](${mentionLink}${item.kind}:${encodeURIComponent(text).replaceAll("(", "%28").replaceAll(")", "%29")})`

// oxlint-disable-next-line ren/no-comments -- Shows what the composer sent for each mention as that mention again, outside inline code.
export function sentMentionLinks(markdown: string, apps: readonly CatalogApp[], items?: readonly Mentions.Item[]) {
  if (!items?.length) return mentionLinks(markdown, apps)
  return mentionLinks(markdown, apps, (part) =>
    Mentions.sentTokens(part, items).reduceRight((text, token) => {
      const link = linkOf(token.item, part.slice(token.start, token.end))
      return text.slice(0, token.start) + link + text.slice(token.end)
    }, part),
  )
}

export const MarkdownScroll = createContext<((viewport: HTMLElement) => void) | undefined>(undefined)

export const MarkdownContext = createContext<{
  readonly apps: ReadonlyArray<CatalogApp>
  readonly streaming: boolean
  readonly mermaid: boolean
  readonly workspaceImage?: ((path: string, alt: string, options: { inline: boolean }) => ReactNode) | undefined
  readonly fileReference?: ((text: string, code: ReactNode) => ReactNode) | undefined
  readonly driveFile?: ((path: string, text: ReactNode, options: { image: boolean }) => ReactNode) | undefined
}>({ apps: [], streaming: false, mermaid: false })

const labelText = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(labelText).join("")
  if (isValidElement<{ children?: ReactNode }>(node)) return labelText(node.props.children)
  return ""
}

const wrapClass = (label: string) => {
  if (/\s/u.test(label.trim())) return ""
  return label.length <= 24 && !/^(?:https?:\/\/|www\.)/iu.test(label) ? "whitespace-nowrap" : "break-all"
}

const inlineIcon = "mr-1 inline-block size-3.5 shrink-0 align-[-2px]"
const mentionIcon = { "aria-hidden": true, className: inlineIcon }
const mentionIcons = new Map(
  Object.entries({ skill: <SkillIcon {...mentionIcon} />, repository: <RepositoryIcon {...mentionIcon} /> }),
)

const brands = [
  { name: "github", hosts: ["github.com"], Mark: GitHubMark },
  { name: "linear", hosts: ["linear.app"], Mark: LinearMark },
  { name: "slack", hosts: ["slack.com"], Mark: SlackMark },
  { name: "notion", hosts: ["notion.so", "notion.site"], Mark: NotionMark },
  { name: "google", hosts: ["docs.google.com", "drive.google.com"], Mark: GoogleMark },
]

function Favicon(props: { host: string; className: string }) {
  const platform = Platform.usePlatform()
  const [loaded, setLoaded] = useState(false)
  return (
    <span className={cn(props.className, "relative")} data-link-icon="favicon" aria-hidden>
      <IconWorld className={cn("size-3.5", loaded && "invisible")} data-link-icon="globe" />
      <img
        ref={(image) => {
          if (image?.complete && image.naturalWidth > 0) setLoaded(true)
        }}
        src={`${platform.serverUrl}/favicons/${encodeURIComponent(props.host)}`}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        className={cn("absolute inset-0 size-3.5 rounded-sm", !loaded && "opacity-0")}
      />
    </span>
  )
}

export function LinkIcon(props: { href: string; streaming: boolean; className?: string | undefined }) {
  const platform = Platform.usePlatform()
  const iconClass = props.className ?? inlineIcon
  const url = URL.parse(props.href)
  if (!url) return null
  const host = url.hostname
  const globe = <IconWorld className={iconClass} data-link-icon="globe" aria-hidden />
  if (url.protocol !== "http:" && url.protocol !== "https:") return globe
  if (url.origin === URL.parse(platform.appUrl)?.origin) {
    if (/^\/tasks\/[^/]+$/u.test(url.pathname))
      return <TaskIcon className={iconClass} data-link-icon="task" aria-hidden />
    return (
      <span data-link-icon="ren" className="contents">
        <Logomark className={iconClass} />
      </span>
    )
  }
  const brand = brands.find((each) => each.hosts.some((name) => host === name || host.endsWith(`.${name}`)))
  if (brand) return <brand.Mark className={iconClass} data-link-icon={brand.name} />
  if (props.streaming || !PublicHost.isPublic(host)) return globe
  return <Favicon key={host} host={host} className={iconClass} />
}

type LinkProps = ComponentProps<"a"> & ExtraProps

export function MarkdownLink(props: LinkProps) {
  const platform = Platform.usePlatform()
  const { href, children } = props
  if (!href) return <span>{children}</span>
  if (href.startsWith(appLink)) {
    const slug = href.slice(appLink.length)
    const app = use(MarkdownContext).apps.find((each) => each.slug === slug)
    return app ? <AppMention app={app} /> : <span>{children}</span>
  }
  if (href.startsWith(mentionLink)) {
    const token = href.slice(mentionLink.length)
    const kind = token.slice(0, token.indexOf(":"))
    return (
      <span
        data-mention-text={decoded(token.slice(kind.length + 1))}
        className="font-semibold whitespace-nowrap text-link"
      >
        {mentionIcons.get(kind) ?? <AgentIcon {...mentionIcon} />}
        {children}
      </span>
    )
  }
  const chat = ChatLink.parse(href, platform.appUrl)
  if (chat) return <ChatChip {...chat} href={href.startsWith(ChatLink.hash) ? undefined : href} label={children} />
  if (href.startsWith("#")) {
    const release = use(MarkdownScroll)
    const { node: _node, ...rest } = props
    return (
      <Link
        appearance="content"
        {...rest}
        target={undefined}
        rel={undefined}
        className={cn("data-footnote-ref" in rest && "no-underline before:content-['['] after:content-[']']")}
        onClick={(event) => {
          event.preventDefault()
          const root = event.currentTarget.closest<HTMLElement>("[data-markdown]")
          const fragment = decoded(href.slice(1))
          if (!fragment || !root) return
          const find = (id: string) => root.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`)
          const target = find(fragment) ?? find(`${root.dataset.markdown}-${fragment.toLowerCase()}`)
          if (!target) return
          let scroller = root.parentElement
          while (scroller && !/auto|scroll/u.test(getComputedStyle(scroller).overflowY))
            scroller = scroller.parentElement
          if (!scroller) return
          release?.(scroller)
          // ast-grep-ignore: no-manual-scroll -- a link jumps to its target in the transcript, which MessageScroller has no API for
          scroller.scrollTo({
            top: scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
          })
        }}
      />
    )
  }
  return <ExternalLink {...props} href={href} />
}

function ExternalLink({ node, href, className, children, onClick, ...rest }: LinkProps & { href: string }) {
  const platform = Platform.usePlatform()
  const copy = useCopy()
  const [menuOpen, setMenuOpen] = useState(false)
  const label = labelText(children)
  const open = () => platform.openExternal(href)
  const link = (
    <Link
      appearance="content"
      href={href}
      external
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented || !/^https?:/iu.test(href)) return
        event.preventDefault()
        open()
      }}
      className={cn(wrapClass(label), className)}
      {...rest}
    />
  )
  return (
    <ContextMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <Tooltip disabled={menuOpen}>
        <TooltipTrigger
          render={
            <ContextMenuTrigger
              render={link}
              onContextMenu={(event) => {
                if (event.button !== 2 || !event.shiftKey) return
                event.nativeEvent.stopPropagation()
                event.preventBaseUIHandler()
              }}
            />
          }
        >
          {node?.children.some((child) => child.type === "element" && child.tagName === "img") ? null : (
            <LinkIcon href={href} streaming={use(MarkdownContext).streaming} />
          )}
          {children}
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={10} className="max-w-90 break-all">
          {href}
        </TooltipContent>
      </Tooltip>
      <ContextMenuContent>
        {contextAction("Open link", IconExternalLink, open)}
        {contextAction("Copy link", IconLink, copy && (() => copy(href, "Link copied")))}
        {contextAction("Copy link text", IconCopy, copy && (() => copy(label, "Link text copied")))}
      </ContextMenuContent>
    </ContextMenu>
  )
}
