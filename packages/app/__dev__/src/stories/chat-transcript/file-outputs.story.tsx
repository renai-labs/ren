import type { SessionMessage } from "@ren/schema/session/message"
import { FileOutputs } from "../../../../src/features/session/file-outputs.js"
import { OpenPanel } from "../../../../src/features/session/open-panel.js"
import { fail, offline, pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { driveLink, screenshotUrl, spaces, type DriveContent } from "./chat.js"
import { pdfUrl, wavUrl } from "./media.js"

const csv = [
  "week,signups,activated_orgs,wau,paid_conversions,churned_seats",
  "2026-10-27,388,74,1912,11,6",
  "2026-11-03,402,81,1987,14,4",
  "2026-11-10,371,69,2015,9,12",
  "2026-11-17,455,97,2140,17,3",
  "2026-11-24,412,88,2203,15,5",
  "2026-12-01,430,90,2251,16,2",
  "2026-12-08,447,95,2290,18,4",
  "2026-12-15,398,79,2244,12,7",
].join("\n")

const markdown = `# Weekly growth review: week of 2026-11-24

**Assumption:** activation rate = activated orgs ÷ signups.

| Metric | This week | Last week | Change |
|---|---|---|---|
| Signups | 412 | 455 | −9.5% |
| Activated orgs | 88 | 97 | −9.3% |
| WAU | 2,203 | 2,140 | +2.9% |

## What moved
- Signups fell after the launch spike, but activation held at 21%.
- Churned seats are back to normal.`

const code = `export function slugify(title: string, taskId?: string, maxLength = 40): string {
  const id = taskId ? clean(taskId) : ""
  const room = id ? maxLength - id.length - 1 : maxLength
  return [id, clean(title).slice(0, room).replace(/-+$/g, "")].filter(Boolean).join("-")
}

function clean(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}`

const log = Array.from(
  { length: 40 },
  (_unused, index) =>
    `2026-11-27T14:${String(10 + index).padStart(2, "0")}:02Z export_job chunk=${index + 1} rows=500 ok`,
).join("\n")

const page = `<!doctype html><html><head><title>Export timing report</title><style>h1{font-size:20px}td,th{padding:4px 12px;border-bottom:1px solid color-mix(in srgb,currentColor 15%,transparent);text-align:left}</style></head><body><h1>Export timing report</h1><p>CSV export of all tasks, before and after streaming.</p><table><tr><th>Tasks</th><th>Before</th><th>After</th></tr><tr><td>1,000</td><td>4.1s</td><td>1.2s</td></tr><tr><td>5,000</td><td>29.8s</td><td>4.9s</td></tr><tr><td>10,000</td><td>timeout</td><td>9.6s</td></tr></table></body></html>`

interface Kind {
  readonly label: string
  readonly file: SessionMessage.DriveFile
  readonly content: DriveContent
}

const kinds: Readonly<Record<string, Kind>> = {
  image: {
    label: "Image",
    file: { path: "brand/export-timing-chart.jpg", name: "export-timing-chart.jpg", mime: "image/jpeg", size: 2936 },
    content: { mime: "image/jpeg", body: screenshotUrl },
  },
  page: {
    label: "Web page (HTML)",
    file: { path: "reports/export-timing.html", name: "export-timing.html", mime: "text/html", size: page.length },
    content: { mime: "text/html", body: page },
  },
  table: {
    label: "Table (CSV)",
    file: { path: "metrics/weekly-growth.csv", name: "weekly-growth.csv", mime: "text/csv", size: csv.length },
    content: { mime: "text/csv", body: csv },
  },
  markdown: {
    label: "Markdown",
    file: {
      path: "reports/weekly-growth-review.md",
      name: "weekly-growth-review.md",
      mime: "text/markdown",
      size: markdown.length,
    },
    content: { mime: "text/markdown", body: markdown },
  },
  code: {
    label: "Code",
    file: { path: "code/slugify.ts", name: "slugify.ts", mime: "text/plain", size: code.length },
    content: { mime: "text/plain", body: code },
  },
  text: {
    label: "Text (a log)",
    file: { path: "logs/export-job.log", name: "export-job.log", mime: "text/plain", size: log.length },
    content: { mime: "text/plain", body: log },
  },
  pdf: {
    label: "PDF",
    file: { path: "contracts/globex-msa-2026.pdf", name: "Globex MSA 2026.pdf", mime: "application/pdf", size: 4321 },
    content: { mime: "application/pdf", body: pdfUrl },
  },
  audio: {
    label: "Audio",
    file: { path: "calls/globex-call-note.wav", name: "globex-call-note.wav", mime: "audio/wav", size: 2044 },
    content: { mime: "audio/wav", body: wavUrl },
  },
  sheet: {
    label: "Spreadsheet (no preview)",
    file: {
      path: "finance/q4-forecast.xlsx",
      name: "q4-forecast.xlsx",
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: 48211,
    },
    content: { mime: "application/octet-stream", body: "" },
  },
  document: {
    label: "Document (no preview)",
    file: {
      path: "handbook/support-tone.docx",
      name: "support-tone.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 23110,
    },
    content: { mime: "application/octet-stream", body: "" },
  },
  slides: {
    label: "Slides (no preview)",
    file: {
      path: "offsite/software-factory-launch.pptx",
      name: "software-factory-launch.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      size: 1844012,
    },
    content: { mime: "application/octet-stream", body: "" },
  },
  archive: {
    label: "Archive (no preview)",
    file: { path: "exports/globex-tasks.zip", name: "globex-tasks.zip", mime: "application/zip", size: 7340032 },
    content: { mime: "application/zip", body: "" },
  },
  other: {
    label: "Other file",
    file: {
      path: "builds/artcraft-launcher-0.19.2-linux-x86_64.AppImage",
      name: "artcraft-launcher-0.19.2-linux-x86_64.AppImage",
      mime: "application/octet-stream",
      size: 13699576,
    },
    content: { mime: "application/octet-stream", body: "" },
  },
}

const order = Object.keys(kinds)

const outputsOf = (ctx: Ctx) => {
  const name = ctx.text("name")
  const chosen = kinds[ctx.get("kind")] ?? kinds.image!
  const listed = ctx.is("kind", "all") ? order.map((key) => kinds[key]!) : [chosen]
  const count = ctx.number("count")
  const total = count <= 1 ? listed.length : count
  return Array.from({ length: total }, (_unused, index) => {
    const kind = listed[index % listed.length]!
    const extension = kind.file.name.slice(kind.file.name.lastIndexOf("."))
    return {
      content: kind.content,
      file: {
        ...kind.file,
        path: index < listed.length ? kind.file.path : kind.file.path.replace(/(\.[^.]+)$/u, `-${index + 1}$1`),
        name: index === 0 && name ? `${name}${extension}` : kind.file.name,
      },
    }
  })
}

export default story({
  title: "File outputs",
  section: "Chat",
  description:
    "Files Ren made or showed during a turn, as cards under its answer: the name, the kind and size, and a preview for images, tables, PDFs, text, code, audio and web pages, with Open and Download on hover. The files come from the turn's show_file steps; each preview reads the file through a signed drive link (GET /drive/file).",
  source: ["packages/app/src/features/session/file-outputs.tsx"],
  dropped:
    "Account: everyone in the space sees the same files. Video: the workbench has no sample clip, so a video card shows the player with nothing to play (same component as audio). Each card arrives with a short slide-in on first render, which is motion, not a state.",
  width: 760,
  controls: {
    kind: control.select(
      "File",
      [{ value: "all", label: "One of each kind" }, ...order.map((key) => ({ value: key, label: kinds[key]!.label }))],
      "all",
    ),
    data: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "loading", label: "Drive link still loading" },
        { value: "deleted", label: "Not in the drive (404)" },
        { value: "failed", label: "Drive link failed (500)" },
        { value: "offline", label: "Offline" },
      ],
      "loaded",
    ),
    panel: control.boolean("Opens in the Files panel", true, {
      help: "Off: a task's chat sheet, where Open shows the file in a dialog instead.",
    }),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "dialog", label: "Opened in the preview dialog (panel off)" },
      ],
      "rest",
      { when: { panel: [false] } },
    ),
    count: control.quantity("Files", 1, [1, 3, 12], {
      help: "1 shows the chosen file (or one of each); more repeats them.",
    }),
    name: control.text("File name", "", {
      help: "Empty: the recorded name. Replaces the first file's name, keeping its extension.",
    }),
  },
  presets: [
    { label: "Long name, narrow", values: { kind: "table", name: text.sentences }, width: 380 },
    { label: "Unbreakable name", values: { kind: "image", name: text.unbreakable }, width: 380 },
    { label: "Right-to-left name", values: { kind: "markdown", name: shape.rtl } },
    { label: "Twelve images", values: { kind: "image", count: 12 } },
  ],
  api: (ctx) => {
    const contents = Object.fromEntries(outputsOf(ctx).map((output) => [output.file.path, output.content]))
    return {
      "GET /drive/file": ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "deleted")
          ? () => fail("NotFoundError", "The file is not in the drive.")
          : ctx.is("data", "failed")
            ? () => fail(500, "The drive is unavailable.")
            : ctx.is("data", "offline")
              ? offline
              : driveLink(contents),
    }
  },
  render: (ctx) => (
    <OpenPanel value={ctx.on("panel") ? () => undefined : undefined}>
      <FileOutputs spaceId={spaces.growth} files={outputsOf(ctx).map((output) => output.file)} />
    </OpenPanel>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "dialog") && !ctx.on("panel")) await play.click('button[aria-label^="Open "]')
  },
})
