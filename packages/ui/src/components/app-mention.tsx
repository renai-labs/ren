import { useState } from "react"
import { cn } from "cn"

export type MentionApp = {
  readonly slug: string
  readonly name: string
  readonly icon: string | null
  readonly brandColor: string | null
}

const mention = /(?<=^|\s)@([a-z0-9][a-z0-9-]*)/giu
export const mentionedSlugs = (text: string) => [
  ...new Set(Array.from(text.matchAll(mention), (match) => match[0].slice(1).toLowerCase())),
]

export function MentionLogo(props: { name: string; icon: string | null; className?: string | undefined }) {
  const [failed, setFailed] = useState<string>()
  return props.icon && failed !== props.icon ? (
    <img
      src={props.icon}
      alt=""
      draggable={false}
      onError={() => setFailed(props.icon ?? undefined)}
      className={cn("inline-block size-[1.25em] rounded-sm bg-white object-contain p-[0.12em]", props.className)}
    />
  ) : (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-[1.25em] items-center justify-center rounded-sm bg-secondary text-[0.7em] text-foreground",
        props.className,
      )}
    >
      {props.name.charAt(0)}
    </span>
  )
}

export function AppMention(props: { app: MentionApp }) {
  return (
    <span data-app-mention={props.app.slug} className="font-semibold whitespace-nowrap text-link">
      <MentionLogo name={props.app.name} icon={props.app.icon} className="mr-[0.3em] align-[-0.28em]" />
      {props.app.name}
    </span>
  )
}

export const mentionLinks = (markdown: string, apps: ReadonlyArray<MentionApp>, sent?: (text: string) => string) => {
  if (!markdown.includes("@") || (!apps.length && !sent)) return markdown
  const slugs = new Set(apps.map((app) => app.slug.toLowerCase()))
  return markdown
    .split(/(```[\s\S]*?```|`[^`\n]*`)/u)
    .map((part, index) => {
      if (index % 2 || !part.includes("@")) return part
      const linked = part.replaceAll(mention, (whole, slug: string) =>
        slugs.has(slug.toLowerCase()) ? `[${whole}](#ren-app:${slug.toLowerCase()})` : whole,
      )
      return sent ? sent(linked) : linked
    })
    .join("")
}
