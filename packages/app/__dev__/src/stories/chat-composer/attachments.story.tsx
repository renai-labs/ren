import type { SessionMessage } from "@ren/schema/session/message"
import { AttachmentGroup } from "@ren/ui/attachment"
import { ImageSet } from "../../../../src/components/image-set.js"
import { DriveFileCards, UploadChips } from "../../../../src/features/session/attachments.js"
import type { Upload } from "../../../../src/lib/use-uploads.js"
import { fail, offline, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast } from "../tasks/task-shape.js"
import { driveLink, screenshotUrl, spaces, type DriveContent } from "../chat-transcript/chat.js"
import { pdfUrl, wavUrl } from "../chat-transcript/media.js"

const csv = "week,signups,activated_orgs,wau\n2026-11-17,455,97,2140\n2026-11-24,412,88,2203\n2026-12-01,430,90,2251"

const roadmap = "# Q1 roadmap\n\n- Software Factory GA\n- Export v2\n- Brain reconnect without a reload"

const page = `<!doctype html><html><head><title>Export timing</title></head><body><h1>Export timing</h1><p>1,000 tasks: 4.1s before, 1.2s after streaming.</p></body></html>`

interface Sample {
  readonly file: SessionMessage.DriveFile
  readonly content: DriveContent
}

const files: ReadonlyArray<Sample> = [
  {
    file: { path: "brand/launch-hero.jpg", name: "launch-hero.jpg", mime: "image/jpeg", size: 2936 },
    content: { mime: "image/jpeg", body: screenshotUrl },
  },
  {
    file: { path: "planning/q1-roadmap.md", name: "q1-roadmap.md", mime: "text/markdown", size: 959 },
    content: { mime: "text/markdown", body: roadmap },
  },
  {
    file: { path: "metrics/weekly-growth.csv", name: "weekly-growth.csv", mime: "text/csv", size: 18_342 },
    content: { mime: "text/csv", body: csv },
  },
  {
    file: { path: "contracts/acme-msa-2026.pdf", name: "acme-msa-2026.pdf", mime: "application/pdf", size: 1_482_113 },
    content: { mime: "application/pdf", body: pdfUrl },
  },
  {
    file: { path: "exports/tasks-2026-11.zip", name: "tasks-2026-11.zip", mime: "application/zip", size: 48_220_416 },
    content: { mime: "application/zip", body: "PK" },
  },
]

const inline: ReadonlyArray<Sample> = [
  {
    file: { path: "reports/export-timing.html", name: "export-timing.html", mime: "text/html", size: page.length },
    content: { mime: "text/html", body: page },
  },
  {
    file: { path: "calls/acme-sync.wav", name: "acme-sync.wav", mime: "audio/wav", size: 2036 },
    content: { mime: "audio/wav", body: wavUrl },
  },
]

const renamed = (sample: Sample, index: number, ctx: Ctx): Sample => {
  const round = Math.floor(index / files.length)
  const name =
    index === 0 && ctx.text("name") ? `${ctx.text("name")}.${sample.file.name.split(".").at(-1)}` : sample.file.name
  const copy = round === 0 ? name : name.replace(/\./u, ` (${round}).`)
  return { ...sample, file: { ...sample.file, name: copy, path: sample.file.path.replace(sample.file.name, copy) } }
}

const filesOf = (ctx: Ctx, count: number) =>
  Array.from({ length: count }, (_unused, index) => renamed(files[index % files.length]!, index, ctx))

const contents = (samples: ReadonlyArray<Sample>) =>
  Object.fromEntries(samples.map((sample) => [sample.file.path, sample.content]))

const driveData = control.data(
  [
    { value: "loaded", label: "Drive links load" },
    { value: "loading", label: "Drive links loading (no thumbnail yet)" },
    { value: "deleted", label: "Files deleted from the drive (404)" },
    { value: "failed", label: "Drive link fails (500)" },
    { value: "offline", label: "Offline" },
  ],
  "loaded",
)

const fileContent = (samples: ReadonlyArray<Sample>) => (request: MockRequest) => {
  const found = samples.find((sample) => sample.file.path === request.query.get("path"))
  if (!found) return fail("NotFoundError", "The file is not in the drive.")
  return {
    path: found.file.path,
    mime: found.file.mime,
    size: found.file.size,
    encoding: "utf8",
    content: found.content.body,
    truncated: false,
  }
}

const driveApi = (ctx: Ctx, samples: ReadonlyArray<Sample>) => ({
  "GET /files/content": ctx.is("data", "loaded")
    ? fileContent(samples)
    : () => fail("NotFoundError", "The file is not in the drive."),
  "GET /drive/file": ctx.is("data", "loading")
    ? pending
    : ctx.is("data", "deleted")
      ? () => fail("NotFoundError", "The file is not in the drive.")
      : ctx.is("data", "failed")
        ? () => fail(500, "The drive is unavailable right now.")
        : ctx.is("data", "offline")
          ? offline
          : driveLink(contents(samples)),
})

const uploadOf = (index: number, ctx: Ctx, error: string | undefined): Upload => {
  const sample = files[(index + 1) % files.length]!.file
  const name = index === 0 && ctx.text("name") ? `${ctx.text("name")}.${sample.name.split(".").at(-1)}` : sample.name
  return {
    id: `upload-${error ? "failed" : "running"}-${index}`,
    file: new Blob(["x"], { type: sample.mime }),
    spaceId: spaces.engineering,
    path: `uploads/${name}`,
    name: index > 0 ? name.replace(/\./u, ` (${index}).`) : name,
    mime: sample.mime,
    size: sample.size,
    progress: error ? 0 : 40,
    controller: new AbortController(),
    ...(error ? { error } : {}),
  }
}

export default story({
  title: "Composer attachments",
  section: "Chat",
  description:
    "The file chips above the message in the composer: files already uploaded to the space's drive (a thumbnail for images, read through a signed drive link, GET /drive/file), files still uploading, and uploads that failed with Retry. Each has ×; a non-image opens its preview, an image zooms.",
  source: ["packages/app/src/features/session/attachments.tsx"],
  dropped:
    "Account: attaching reads no role. Upload progress is not drawn (the chip says Uploading with the size). Quotes and pasted text share the row; they are in the Composer story.",
  width: 720,
  controls: {
    data: driveData,
    disabled: control.boolean("Disabled (message sending)", false),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "preview", label: "File preview open (click a document)" },
        {
          value: "zoom",
          label: "Image zoomed (click the thumbnail)",
          note: "The thumbnail loads only once the chip is on screen; in the sweep's hidden frame it never does, so the zoom opens only when you view it.",
        },
      ],
      "rest",
      { when: { data: ["loaded"] } },
    ),
    files: control.quantity("Uploaded files", 3, [0, 1, 3, 10]),
    uploading: control.quantity("Uploading", 1, [0, 1, 3]),
    failed: control.quantity("Failed uploads", 1, [0, 1, 3]),
    error: control.text(
      "Upload error",
      "The space’s drive is full. Delete files in Drive or ask an admin for more room.",
    ),
    name: control.text("First file name", ""),
  },
  presets: [
    { label: "Ten files (the most a message takes)", values: { files: 10, uploading: 0, failed: 0 } },
    { label: "Long names, narrow", values: { name: text.unbreakable }, width: 360 },
    { label: "Long error", values: { error: text.sentences, failed: 1 }, width: 480 },
    { label: "Right-to-left names", values: { name: shape.rtl } },
  ],
  api: (ctx) => driveApi(ctx, filesOf(ctx, ctx.number("files"))),
  render: (ctx) => (
    <div data-slot="composer">
      <ImageSet>
        <AttachmentGroup className="w-full py-0">
          <UploadChips
            spaceId={spaces.engineering}
            files={filesOf(ctx, ctx.number("files")).map((sample) => sample.file)}
            uploads={[
              ...Array.from({ length: ctx.number("uploading") }, (_unused, index) => uploadOf(index, ctx, undefined)),
              ...Array.from({ length: ctx.number("failed") }, (_unused, index) =>
                uploadOf(index + 2, ctx, ctx.text("error") || "Upload failed"),
              ),
            ]}
            disabled={ctx.on("disabled")}
            onRetry={() => undefined}
            onCancel={() => undefined}
            onRemove={() => undefined}
          />
        </AttachmentGroup>
      </ImageSet>
    </div>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "rest") || !ctx.is("data", "loaded")) return
    if (ctx.is("state", "preview")) {
      await play.click(await play.find('[aria-label="Open q1-roadmap.md"]'))
      await play.find("[role=dialog]")
      return
    }
    await play.hover("[data-slot=attachment]")
    const thumbnail = await play.find("[data-slot=attachment-media] img", 8000).catch(() => undefined)
    if (!thumbnail) return
    await play.click(thumbnail)
    await play.find("[role=dialog]")
  },
})

export const Sent = story({
  title: "Sent message files",
  section: "Chat",
  description:
    "The files on a message the user sent: cards for documents and images (thumbnail, Download on hover, a click opens the preview), and inline players for web pages and audio. Each reads the space's drive through a signed link (GET /drive/file).",
  source: ["packages/app/src/features/session/attachments.tsx"],
  dropped:
    "Account: reading a file reads no role. The web page and audio players have their own stories (Web page output, File outputs); here they only show where they land. Video: no sample clip.",
  width: 640,
  controls: {
    data: driveData,
    inline: control.select(
      "Kinds",
      [
        { value: "cards", label: "Documents and images (cards)" },
        { value: "mixed", label: "With a web page and audio (inline)" },
      ],
      "cards",
    ),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "preview", label: "File preview open" },
        {
          value: "zoom",
          label: "Image zoomed",
          note: "The thumbnail loads only once the card is on screen; in the sweep's hidden frame it never does.",
        },
        { value: "download", label: "Download pressed (toast when it fails)" },
      ],
      "rest",
    ),
    count: control.quantity("Files", 3, [1, 3, 10]),
    name: control.text("First file name", ""),
  },
  presets: [
    { label: "Deleted image (Not in the drive card)", values: { data: "deleted", count: 1 } },
    { label: "Long names, narrow", values: { name: text.unbreakable, count: 3 }, width: 360 },
  ],
  api: (ctx) => driveApi(ctx, [...filesOf(ctx, ctx.number("count")), ...inline]),
  render: (ctx) => (
    <ImageSet>
      <div data-slot="message-scroller-content" className="flex flex-col items-end gap-2">
        <DriveFileCards
          spaceId={spaces.engineering}
          files={[
            ...filesOf(ctx, ctx.number("count")).map((sample) => sample.file),
            ...(ctx.is("inline", "mixed") ? inline.map((sample) => sample.file) : []),
          ]}
          className="max-w-full justify-end-safe"
        />
      </div>
    </ImageSet>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "rest")) return
    if (ctx.is("state", "preview")) {
      if (!ctx.is("data", "loaded") || ctx.number("count") < 2) return
      await play.click(await play.find('[aria-label="Open q1-roadmap.md"]'))
      await play.find("[role=dialog]")
      return
    }
    if (ctx.is("state", "zoom")) {
      if (!ctx.is("data", "loaded")) return
      await play.hover("[data-slot=attachment]")
      const thumbnail = await play.find("[data-slot=attachment-media] img", 8000).catch(() => undefined)
      if (!thumbnail) return
      await play.click(thumbnail)
      await play.find("[role=dialog]")
      return
    }
    if (ctx.is("data", "deleted")) return
    await play.hover("[data-slot=attachment]")
    await play.click(await play.find('[aria-label^="Download "]'))
    if (ctx.is("data", "failed", "offline")) await holdToast(play)
  },
})
