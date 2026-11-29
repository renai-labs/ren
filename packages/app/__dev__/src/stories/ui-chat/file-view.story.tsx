import { IconAt, IconLayoutSidebarLeftExpand } from "@tabler/icons-react"
import { useState } from "react"
import { Button } from "@ren/ui/button"
import { FileView } from "@ren/ui/file-view"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const files = {
  ts: {
    path: "packages/server/src/retry.ts",
    contents: `import { Duration, Effect, Schedule } from "effect"
import { Delivery } from "./delivery.js"

const delays = [Duration.seconds(2), Duration.seconds(8), Duration.seconds(30)]

export const retry = (delivery: Delivery.Info) =>
  Delivery.send(delivery).pipe(
    Effect.retry({
      schedule: Schedule.fromDelays(...delays),
      while: (error) => error.status >= 500,
    }),
    Effect.tapError((error) => Delivery.markFailed(delivery, { status: error.status, body: error.body })),
  )
`,
  },
  md: {
    path: "docs/webhooks.md",
    contents: `# Webhook deliveries

A delivery that fails with a 5xx is retried three times: after 2s, 8s and 30s.

After the third failure the delivery is marked failed. The channel settings show the last response body so an admin can see why the receiver rejected it.

- Slack, GitHub and custom receivers share one queue.
- A 4xx is never retried.
`,
  },
  json: {
    path: "packages/app/package.json",
    contents: `{
  "name": "@ren/app",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  }
}
`,
  },
} as const

type Kind = keyof typeof files

function contentsOf(ctx: Ctx) {
  const base = ctx.text("contents") || files[ctx.get<Kind>("kind")].contents
  const extra = Array.from(
    { length: ctx.number("count") },
    (_unused, index) => `export const handler${index + 1} = (delivery: Delivery.Info) => retry(delivery)`,
  ).join("\n")
  return extra ? `${base}\n${extra}\n` : base
}

function Viewer(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const [wrap, setWrap] = useState(ctx.on("wrap"))
  const path = ctx.text("path") || files[ctx.get<Kind>("kind")].path
  const parts = path.split("/")
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border bg-card" style={{ height: 520 }}>
      <FileView
        path={path}
        contents={contentsOf(ctx)}
        theme={ctx.theme}
        wrap={wrap}
        onWrapChange={setWrap}
        line={ctx.is("state", "line") ? 9 : undefined}
        breadcrumb={
          <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <Button variant="ghost" size="icon-sm" aria-label="Show files" className="text-muted-foreground">
              <IconLayoutSidebarLeftExpand />
            </Button>
            <span className="min-w-0 truncate">{parts.slice(0, -1).join(" / ")}</span>
            <span className="shrink-0 font-medium text-foreground">{parts.at(-1)}</span>
          </div>
        }
        meta={ctx.on("truncated") ? "Showing the start of 4.2 MB" : null}
        actions={
          <Button variant="ghost" size="icon-sm" aria-label="Mention in prompt" className="text-muted-foreground">
            <IconAt />
          </Button>
        }
      />
    </div>
  )
}

export default story({
  title: "File view",
  section: "Files and code",
  description:
    "One file of a chat's workspace in the Files panel: the breadcrumb, Wrap lines, Find in file (Ctrl+F) and the panel's actions on top, the highlighted code below, virtualized past 200 lines; a link to a line scrolls to it and flashes it. The file browser reads the file from the workspace.",
  source: ["packages/ui/src/components/file-view.tsx"],
  dropped:
    "Data and Account: loading, failed and binary files are drawn by the file browser around the view (OpenFile), and Markdown's rendered mode replaces it entirely.",
  width: 760,
  controls: {
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        {
          value: "find",
          label: "Find in file, with matches",
        },
        { value: "noMatch", label: "Find in file, no results" },
        { value: "line", label: "Opened at line 9 (flashes for 1.5s)" },
      ],
      "rest",
    ),
    kind: control.select(
      "File",
      [
        { value: "ts", label: "TypeScript" },
        { value: "md", label: "Markdown (source)" },
        { value: "json", label: "JSON" },
      ],
      "ts",
    ),
    wrap: control.boolean("Wrap lines (preference)", false),
    truncated: control.boolean("Too big: showing the start", false),
    count: control.quantity("Extra lines", 0, [0, 40, 400], { help: "Above 200 lines the view is virtualized." }),
    path: control.text("Path", "", { help: "Empty: the file's own path." }),
    contents: control.text("Contents", "", { multiline: true, help: "Empty: the sample file." }),
  },
  presets: [
    { label: "Long file (virtualized)", values: { count: 400 } },
    { label: "Long line, no wrap", values: { contents: `const url = "${text.url}${text.url}"\n` } },
    { label: "Long line, wrapped", values: { contents: `const url = "${text.url}${text.url}"\n`, wrap: true } },
    { label: "Too big, narrow", values: { truncated: true }, width: 420 },
    {
      label: "Unbreakable path, narrow",
      values: { path: `packages/${text.unbreakable}/${text.identifier}.ts` },
      width: 420,
    },
    { label: "Right-to-left content", values: { contents: `${shape.rtl}\n${shape.mixed}\n`, kind: "md" } },
    { label: "Empty file", values: { contents: " " } },
  ],
  render: (ctx) => <Viewer key={JSON.stringify(ctx.values)} ctx={ctx} />,
  play: async (ctx, play) => {
    if (!ctx.is("state", "find", "noMatch")) return
    await play.click('[aria-label="Find in file"]')
    await play.type(ctx.is("state", "find") ? "delivery" : "kubernetes", 'input[aria-label="Find in file"]')
    await play.wait(300)
  },
})
