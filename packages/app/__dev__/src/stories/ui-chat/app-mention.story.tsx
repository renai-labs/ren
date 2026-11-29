import { AppMention, MentionLogo, mentionLinks, type MentionApp } from "@ren/ui/app-mention"
import { useRecorded } from "../../kit/data.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

interface AppPage {
  items: Array<{ slug: string; name: string; icon: string | null }>
}

const connected = "GET /apps?connected=true&page=1&pageSize=100"
const broken = "data:image/png;base64,AAAA"

const appSlugs = ["linear", "github", "notion", "sentry", "figma", "stripe"] as const

function useApps(): ReadonlyArray<MentionApp> {
  return useRecorded<AppPage>(connected).items.map((app) => ({
    slug: app.slug,
    name: app.name,
    icon: app.icon,
    brandColor: null,
  }))
}

function Mention(props: { slug: string; icon: string; name: string; before: string; after: string; size: string }) {
  const found = useApps().find((app) => app.slug === props.slug)
  const app: MentionApp = {
    slug: props.slug,
    name: props.name || found?.name || props.slug,
    icon: props.icon === "loaded" ? (found?.icon ?? null) : props.icon === "broken" ? broken : null,
    brandColor: null,
  }
  return (
    <p className={props.size === "reading" ? "text-base leading-[1.7]" : "text-sm"}>
      {props.before} <AppMention app={app} /> {props.after}
    </p>
  )
}

function Logos(props: { size: string }) {
  const apps = useApps()
  return (
    <ul className="flex flex-col gap-2">
      {apps.map((app) => (
        <li key={app.slug} className={props.size === "reading" ? "flex items-center gap-2 text-base" : "flex items-center gap-2 text-sm"}>
          <MentionLogo name={app.name} icon={app.icon} />
          <MentionLogo name={app.name} icon={null} />
          {app.name}
        </li>
      ))}
    </ul>
  )
}

function Links(props: { markdown: string }) {
  const apps = useApps()
  return (
    <div className="grid gap-3 text-sm">
      <div>
        <div className="mb-1 text-xs text-muted-foreground">What Ren wrote</div>
        <pre className="rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{props.markdown}</pre>
      </div>
      <div>
        <div className="mb-1 text-xs text-muted-foreground">After mentionLinks (what the markdown renders)</div>
        <pre className="rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{mentionLinks(props.markdown, apps)}</pre>
      </div>
    </div>
  )
}

export default story({
  title: "App mention",
  section: "Chat kit",
  description:
    "An app named in a message (@linear): its logo and name in the link colour. Ren's replies get it through mentionLinks, which turns @slug into a link the markdown draws as an AppMention; the app page's example prompts use it directly. The apps come from the organization's connected apps.",
  source: ["packages/ui/src/components/app-mention.tsx"],
  dropped:
    "Account (anyone sees the same mention). brandColor is part of the type but nothing reads it. A mention has no hover or menu of its own.",
  width: 560,
  controls: {
    part: control.select(
      "Part",
      [
        { value: "mention", label: "Mention in a sentence (AppMention)" },
        { value: "logos", label: "Every connected app's logo (MentionLogo)" },
        { value: "links", label: "Markdown in, links out (mentionLinks)" },
      ],
      "mention",
    ),
    app: control.select("App", appSlugs, "linear", { when: { part: ["mention"] } }),
    icon: control.state(
      [
        { value: "loaded", label: "Logo loads" },
        { value: "broken", label: "Logo fails to load (letter)" },
        { value: "none", label: "App has no logo (letter)" },
      ],
      "loaded",
      { label: "Logo", when: { part: ["mention"] } },
    ),
    size: control.select(
      "Text size",
      [
        { value: "reading", label: "Reading text (a reply)" },
        { value: "small", label: "Small (app page prompts)" },
      ],
      "reading",
      { when: { part: ["mention", "logos"] } },
    ),
    name: control.text("App name", "", {
      help: "Empty: the app's own name.",
      when: { part: ["mention"] },
    }),
    before: control.text("Text before", "I filed the bug in", { when: { part: ["mention"] } }),
    after: control.text("Text after", "and linked the Sentry issue.", { when: { part: ["mention"] } }),
    markdown: control.text(
      "Markdown",
      "Ask @linear for the open bugs, then post a summary with @notion. `@github` in code stays as it is, and @unknown is not an app.",
      { multiline: true, when: { part: ["links"] } },
    ),
  },
  presets: [
    {
      label: "Long app name, narrow",
      values: { name: text.sentences },
      width: 320,
      note: "The mention never wraps (whitespace-nowrap): a long name runs past a narrow column.",
    },
    { label: "Unbreakable name", values: { name: text.unbreakable }, width: 320 },
    { label: "Right-to-left sentence", values: { before: shape.rtl, after: shape.mixed } },
    { label: "Emoji name", values: { name: shape.emoji, icon: "none" } },
  ],
  render: (ctx) =>
    ctx.is("part", "logos") ? (
      <Logos size={ctx.get("size")} />
    ) : ctx.is("part", "links") ? (
      <Links markdown={ctx.text("markdown")} />
    ) : (
      <Mention
        slug={ctx.get("app")}
        icon={ctx.get("icon")}
        name={ctx.text("name")}
        before={ctx.text("before")}
        after={ctx.text("after")}
        size={ctx.get("size")}
      />
    ),
})
