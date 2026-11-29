import { HtmlPage } from "../../../../src/features/session/html-page.js"
import { fail, offline, pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { driveLink, screenshotUrl, spaces } from "./chat.js"

const styles = {
  themed:
    "h1{font-size:20px}td,th{padding:4px 12px;text-align:left;border-bottom:1px solid color-mix(in srgb,currentColor 15%,transparent)}",
  own: "body{background:#fff;color:#1f2328;font:14px system-ui;margin:0;padding:16px}h1{font-size:20px}td,th{padding:4px 12px;text-align:left;border-bottom:1px solid #d0d7de}",
  ink: "body{color:#222;font:14px system-ui}h1{font-size:20px}td,th{padding:4px 12px;text-align:left;border-bottom:1px solid #ddd}",
} as const

type Style = keyof typeof styles

const rowsOf = (count: number) =>
  Array.from({ length: count }, (_unused, index) => {
    const tasks = (index + 1) * 1000
    return `<tr><td>${tasks.toLocaleString("en")}</td><td>${tasks > 5000 ? "timeout" : `${(tasks / 168).toFixed(1)}s`}</td><td>${(tasks / 1040).toFixed(1)}s</td></tr>`
  }).join("")

const pageOf = (ctx: Ctx) =>
  `<!doctype html><html><head><title>${ctx.text("title")}</title><style>${styles[ctx.get<Style>("style")]}</style></head><body><h1>${ctx.text("title")}</h1><p>CSV export of all tasks, before and after streaming the rows.</p>${ctx.on("image") ? `<img src="${screenshotUrl}" alt="The to-dos while Ren worked" style="max-width:100%">` : ""}<table><tr><th>Tasks</th><th>Before</th><th>After</th></tr>${rowsOf(ctx.number("rows"))}</table></body></html>`

const file = { path: "reports/export-timing.html", name: "export-timing.html", mime: "text/html", size: 1840 }

export default story({
  title: "Web page output",
  section: "Chat",
  description:
    "An HTML file Ren made, run in a sandboxed frame inside the chat at its own height, themed with the app's colours unless it brings its own, with a full-screen view that zooms and downloads. Its bytes come through a signed drive link (GET /drive/file); it renders in file outputs and in a message's attachments.",
  source: ["packages/app/src/features/session/html-page.tsx"],
  dropped:
    "Account: the same for everyone in the space. The image dialog opens when someone clicks an image inside the sandboxed page, which the workbench cannot click across the frame. 'Blocked: this page tried to open another site' needs the page to navigate itself away.",
  width: 760,
  controls: {
    data: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "loading", label: "Loading (keeps its last height)" },
        { value: "missing", label: "Not in the drive" },
        { value: "failed", label: "Failed to load" },
        { value: "offline", label: "Offline" },
      ],
      "loaded",
    ),
    style: control.select(
      "Page colours",
      [
        { value: "themed", label: "None of its own: themed by Ren" },
        { value: "own", label: "Its own light page" },
        {
          value: "ink",
          label: "Dark text, no background",
          note: "In dark mode the page keeps its #222 text on Ren's dark background: nearly unreadable. The page brings its colour but not its background.",
        },
      ],
      "themed",
    ),
    state: control.state(
      [
        { value: "rest", label: "In the chat" },
        { value: "full", label: "Full screen" },
        { value: "zoomed", label: "Full screen, zoomed to 150%" },
      ],
      "rest",
    ),
    image: control.boolean("Page has an image", false),
    rows: control.quantity("Table rows", 3, [0, 3, 40]),
    title: control.text("Page title", "Export timing report"),
  },
  presets: [
    { label: "Tall page", values: { rows: 40 } },
    { label: "Long title, narrow", values: { title: text.sentences }, width: 380 },
    { label: "Unbreakable title", values: { title: text.unbreakable }, width: 380 },
    { label: "Right-to-left", values: { title: shape.rtl } },
  ],
  api: (ctx) => ({
    "GET /drive/file": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "missing")
        ? () => fail("NotFoundError", "The file is not in the drive.")
        : ctx.is("data", "failed")
          ? () => fail(500, "The drive is unavailable.")
          : ctx.is("data", "offline")
            ? offline
            : driveLink({ [file.path]: { mime: "text/html", body: pageOf(ctx) } }),
  }),
  render: () => <HtmlPage spaceId={spaces.growth} file={file} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "rest") || !ctx.is("data", "loaded")) return
    await play.click('[aria-label="Open full screen"]')
    if (!ctx.is("state", "zoomed")) return
    await play.click('[aria-label="Zoom in"]')
    await play.click('[aria-label="Zoom in"]')
  },
})
