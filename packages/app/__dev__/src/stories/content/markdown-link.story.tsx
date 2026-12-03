import type { ReactNode } from "react"
import { LinkIcon, MarkdownContext, MarkdownLink } from "../../../../src/components/markdown-link.js"
import { Platform } from "../../../../src/platform/platform.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { useCatalogApp } from "../apps/shared.js"
import { ids } from "../spaces-core/shape.js"
const section = "Files and code",
  source = ["packages/app/src/components/markdown-link.tsx"]
const destinations = {
  task: "/tasks/tsk_01M8BCE9P8B2MGYB8YW39R1WY6",
  ren: "/settings/preferences",
  github: "https://github.com/example/release",
  linear: "https://linear.app/example/issue/ENG-101",
  slack: "https://team.slack.com/archives/release",
  notion: "https://team.notion.site/Checklist",
  google: "https://docs.google.com/document/d/example",
  public: "https://docs.example.org/releases",
  private: "http://localhost/notes",
  mail: "mailto:team@example.org",
  relative: "reports/release",
}
const extra = {
  anchor: "#checklist",
  footnote: "#note-1",
  app: "#ren-app:github",
  unknownApp: "#ren-app:missing",
  chat: `#ren-chat:${ids.chat}`,
  skill: "#ren-mention:skill:release-check",
  agent: "#ren-mention:agent:reviewer",
  repository: "#ren-mention:repository:handbook",
  none: "",
}
const hrefOf = (ctx: Ctx) => {
  const href = { ...destinations, ...extra }[ctx.get<keyof typeof destinations | keyof typeof extra>("kind")]
  return href.startsWith("/") ? location.origin + href : href
}
const shared = { section, source }
const display = {
  streaming: control.boolean("Streaming reply"),
  favicon: control.select("Site icon", ["loaded", "failed"], "loaded", {
    when: { kind: ["public"], streaming: [false] },
  }),
}
const iconUrl =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#6975e2"/><path d="M4 5h8M4 8h6M4 11h4" stroke="white"/></svg>',
  )
function LocalIconHost({ ctx, children }: { ctx: Ctx; children: ReactNode }) {
  const platform = Platform.usePlatform()
  return (
    <Platform.Provider
      value={{
        ...platform,
        serverUrl: (ctx.is("favicon", "failed") ? "data:image/png;base64,AQID" : iconUrl) + "#fixture",
      }}
    >
      {children}
    </Platform.Provider>
  )
}
export const icon = story({
  ...shared,
  title: "Markdown link icon",
  controls: { kind: control.select("Destination", Object.keys(destinations), "github"), ...display },
  render: (ctx) => (
    <LocalIconHost ctx={ctx}>
      <LinkIcon href={hrefOf(ctx)} streaming={ctx.on("streaming")} />
    </LocalIconHost>
  ),
})
const external = [
  "github",
  "linear",
  "slack",
  "notion",
  "google",
  "public",
  "private",
  "task",
  "ren",
  "mail",
  "relative",
]
function LinkSample({ ctx }: { ctx: Ctx }) {
  const app = useCatalogApp("github")
  const anchor = ctx.is("kind", "anchor", "footnote")
  const link = (
    <MarkdownLink href={hrefOf(ctx)} {...(ctx.is("kind", "footnote") ? { "data-footnote-ref": "" } : {})}>
      {ctx.text("label")}
    </MarkdownLink>
  )
  return (
    <LocalIconHost ctx={ctx}>
      <MarkdownContext value={{ apps: [app], streaming: ctx.on("streaming"), mermaid: false }}>
        {anchor ? (
          <div className="h-36 overflow-y-auto">
            <article data-markdown="workbench">
              {link}
              <p className="mt-44" id={ctx.is("kind", "footnote") ? "note-1" : "checklist"}>
                Release checklist
              </p>
            </article>
          </div>
        ) : (
          link
        )}
      </MarkdownContext>
    </LocalIconHost>
  )
}
export default story({
  ...shared,
  title: "Markdown link",
  at: "/settings/preferences",
  width: 400,
  controls: {
    kind: control.select("Destination", [...Object.keys(destinations), ...Object.keys(extra)], "github"),
    label: control.text("Link text", "Release notes"),
    ...display,
    clipboard: control.select("Clipboard", ["available", "unavailable", "denied"], "available", {
      when: { kind: external },
    }),
    state: control.state(["rest", "tooltip", "context-menu", "copy-address", "copy-text"], "rest", {
      when: { kind: external },
    }),
  },
  platform: (ctx) =>
    ctx.is("clipboard", "unavailable")
      ? { writeClipboardText: undefined }
      : ctx.is("clipboard", "denied")
        ? {
            writeClipboardText: async () => {
              throw new Error("Clipboard permission denied.")
            },
          }
        : {},
  render: (ctx) => <LinkSample ctx={ctx} />,
  play: async (ctx, play) => {
    if (!external.includes(ctx.get("kind")) || ctx.is("state", "rest")) return
    const link = await play.find("a[href]")
    if (ctx.is("state", "tooltip")) {
      await play.hover(link)
      return
    }
    const box = link.getBoundingClientRect()
    link.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.x + 5,
        clientY: box.y + 5,
      }),
    )
    await play.find("[role=menu]")
    if (!ctx.is("clipboard", "unavailable") && ctx.is("state", "copy-address", "copy-text"))
      await play.click(ctx.is("state", "copy-address") ? "text=Copy link" : "text=Copy link text")
  },
})
