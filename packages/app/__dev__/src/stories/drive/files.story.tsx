import type { FileSystemEntry } from "@ren/client"
import { Drive } from "@ren/schema/drive"
import { DriveCrumbs } from "../../../../src/features/drive/drive-crumbs.js"
import { DriveLink } from "../../../../src/features/drive/drive-link.js"
import { DriveViews } from "../../../../src/features/drive/drive-views.js"
import { Page } from "../../../../src/components/page.js"
import { Table, TableBody } from "@ren/ui/table"
import { EntryRow, Listing, PinnedRows, Upload } from "../../../../src/features/drive/drive-page.js"
import type { Play } from "../../kit/play.js"
import { DriveViewer, Facts } from "../../../../src/features/drive/drive-viewer.js"
import { fail, json, offline, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { documents, driveLink, screenshots, toneWav } from "../content/assets.js"

const space = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const orgRoot = "/drive"
const spaceRoot = `/spaces/${space}/drive`
const out = (ctx: Ctx) =>
  ctx.is("scope", "space") ? ({ kind: "space", spaceId: space } as const) : ({ kind: "org" } as const)
const scope = control.select("Drive", ["organization", "space"])
const folder = "launch/planning/"
const notes = "# Launch checklist\n\n- [x] Review the rollout plan\n- [ ] Confirm the release window\n"
const filename = "launch-checklist.md"
const timestamp = "2026-11-27T14:30:00.000Z"
const section = "Drive"
const root = "packages/app/src/features/drive/"
const source = root + "drive-page.tsx"
const filesAt = (inSpace: boolean) => (inSpace ? spaceRoot : orgRoot)
const fileSamples = [filename, "sign-off.png", "estimates.csv", "notes/", "platform-review.pdf", "meeting.webm"]
const entry = (path: string, unknown = false): FileSystemEntry =>
  path.endsWith("/")
    ? { path, type: "directory" }
    : { path, type: "file", mime: Drive.typeOf(path), ...(unknown ? {} : { size: 2456, modifiedAt: timestamp }) }
function filesApi(ctx: Ctx) {
  const prefix = ctx.is("location", "subfolder") ? folder : ""
  const entries = Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("count") }, (_, i) =>
    entry(
      prefix +
        (i === 0 ? ctx.text("name").replaceAll("/", "-") || filename : (i < 6 ? "" : `${i + 1}-`) + fileSamples[i % 6]),
      !ctx.on("metadata"),
    ),
  )
  return {
    "GET /files": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "offline")
        ? offline
        : ctx.is("data", "failed")
          ? fail("UnavailableError", "Drive is temporarily unavailable.")
          : () => ({
              entries,
              cursor: null,
              actions: ctx.is("access", "download-only")
                ? []
                : ctx.is("access", "upload-only")
                  ? ["upload"]
                  : ["upload", "remove"],
            }),
    "DELETE /files": (req: MockRequest) => {
      if (ctx.is("state", "deleting")) return pending
      if (ctx.is("state", "delete-failed")) return fail("ForbiddenError", "You can no longer delete this file.")
      const path = req.query.get("path")
      const index = entries.findIndex((item) => item.path === path)
      if (index !== -1) entries.splice(index, 1)
      return json(null, 204)
    },
    "GET /drive/file": fail("NotFoundError", "The file is no longer available."),
    "POST /drive/uploads": ctx.is("state", "uploading")
      ? pending
      : ctx.is("state", "upload-failed")
        ? fail("UnavailableError", "Upload unavailable.")
        : (req: MockRequest) => {
            if (req.body && typeof req.body === "object" && "path" in req.body && typeof req.body.path === "string")
              entries.push(entry(req.body.path))
            return { uploadId: "preview", uploadUrl: "about:blank", fields: {}, expiresAt: timestamp }
          },
  }
}
async function fileAction(ctx: Ctx, play: Play, inSpace: boolean) {
  if ((ctx.values.data !== undefined && !ctx.is("data", "loaded")) || ctx.is("state", "listed")) return
  if (ctx.is("state", "no-match"))
    return play.type(
      "zz-no-matching-file",
      inSpace || ctx.is("location", "subfolder")
        ? 'input[aria-label="Search this folder"]'
        : 'input[aria-label="Search Drive"]',
    )
  if (ctx.is("state", "dragging", "uploading", "upload-failed", "uploaded", "too-large")) {
    if (ctx.is("access", "download-only")) return
    const file = new File([notes], "release-notes.md", { type: "text/markdown" })
    if (ctx.is("state", "too-large")) Object.defineProperty(file, "size", { value: Drive.maxUploadBytes + 1 })
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(file)
    const input = await play.find('input[type="file"][multiple]')
    if (ctx.is("state", "dragging")) {
      window.dispatchEvent(new DragEvent("dragenter", { dataTransfer }))
      return
    }
    if (input instanceof HTMLInputElement) {
      input.files = dataTransfer.files
      input.dispatchEvent(new Event("change", { bubbles: true }))
    }
    await play.find("[data-sonner-toast]")
    return
  }
  if (ctx.number("count") === 0) return
  await play.click('[data-file-row] button[aria-label$=" actions"]')
  if (ctx.is("state", "file-menu")) return
  if (ctx.is("state", "download-failed")) {
    await play.click("text=Download")
    return
  }
  if (!ctx.is("access", "upload-and-delete")) return
  await play.click("text=Delete")
  if (!ctx.is("state", "delete-confirmation")) await play.click('[role="dialog"] [data-variant="destructive"]')
}
const routeStory = (inSpace: boolean) =>
  story({
    title: inSpace ? "Space Drive files" : "Organization Drive files",
    section,
    description: inSpace
      ? "SpaceDrivePage exposes the real file list, permissions, upload path and actions for one space."
      : "DrivePage shows files, folders and pinned spaces. File actions never reach the host or backend in this preview.",
    source: [
      source,
      inSpace
        ? "packages/app/src/routes/_authed/_shell/spaces/$spaceId/drive/index.tsx"
        : "packages/app/src/routes/_authed/_shell/drive/index.tsx",
    ],
    controls: {
      data: control.data(["loaded", "loading", "empty", "failed", "offline"]),
      state: control.state([
        "listed",
        "no-match",
        "file-menu",
        "delete-confirmation",
        "deleting",
        "delete-failed",
        "deleted",
        "download-failed",
        "dragging",
        "uploading",
        "uploaded",
        "upload-failed",
        "too-large",
      ]),
      location: control.select("Location", ["root", "subfolder"]),
      access: control.account(["upload-and-delete", "download-only", "upload-only"]),
      count: control.quantity("Entries", 6, [1, 6, 18, 80]),
      name: control.text("First file", filename),
      metadata: control.boolean("Size and modification time", true),
    },
    route: (ctx) => filesAt(inSpace) + (ctx.is("location", "subfolder") ? `?folder=${encodeURIComponent(folder)}` : ""),
    api: filesApi,
    platform: () => ({ upload: async () => undefined }),
    play: (ctx, play) => fileAction(ctx, play, inSpace),
  })

export default routeStory(false)
export const spaceDrive = routeStory(true)

const host = { section, at: orgRoot, width: 840, source: [source] } as const
const homeSpace = (ctx: Ctx) => (ctx.is("scope", "space") ? space : undefined)
const access = control.account(["upload-and-delete", "download-only", "upload-only"])
const listControls = {
  scope,
  access,
  location: control.select("Location", ["root", "subfolder"]),
  data: control.data(["loaded", "loading", "empty", "failed", "offline"]),
  name: control.text("File name", filename),
  count: control.quantity("Entries", 6, [0, 1, 6, 40]),
  metadata: control.boolean("Include metadata", true),
}
export const listing = story({
  ...host,
  title: "Drive file listing",
  controls: { ...listControls, query: control.text("Filter files", "") },
  api: filesApi,
  render: (ctx) => (
    <Listing
      home={out(ctx)}
      space={homeSpace(ctx)}
      folder={ctx.is("location", "subfolder") ? folder : ""}
      query={ctx.text("query")}
    />
  ),
})
export const pinned = story({
  ...host,
  title: "Pinned Drive rows",
  controls: { scope, query: control.text("Filter pinned locations", "") },
  render: (ctx) => (
    <Table layout="bleed" className="table-fixed">
      <TableBody>
        <PinnedRows home={out(ctx)} space={homeSpace(ctx)} query={ctx.text("query")} />
      </TableBody>
    </Table>
  ),
})
function fileRow(ctx: Ctx) {
  const path = (ctx.text("name") || filename).replaceAll("/", "-") + (ctx.is("type", "folder") ? "/" : "")
  return (
    <Table layout="bleed" className="table-fixed">
      <TableBody>
        <EntryRow
          home={out(ctx)}
          entry={entry(path, !ctx.on("metadata"))}
          space={homeSpace(ctx)}
          folder=""
          actions={
            ctx.is("access", "upload-and-delete")
              ? ["upload", "remove"]
              : ctx.is("access", "upload-only")
                ? ["upload"]
                : []
          }
        />
      </TableBody>
    </Table>
  )
}
const rowControls = {
  scope,
  name: control.text("File name", filename),
  metadata: control.boolean("Include metadata", true),
}
async function rowMenu(play: Play) {
  await play.click('[data-file-row] button[aria-label$=" actions"]')
}
export const row = story({
  ...host,
  title: "Drive entry row",
  controls: {
    ...rowControls,
    type: control.select("Kind", ["file", "folder"]),
    access,
    menu: control.boolean("Actions menu", false, { when: { type: ["file"] } }),
  },
  api: filesApi,
  render: fileRow,
  play: async (ctx, play) => {
    if (ctx.is("type", "file") && ctx.on("menu")) await rowMenu(play)
  },
})
export const confirmDelete = story({
  ...host,
  title: "Delete Drive file dialog",
  overlay: true,
  height: 580,
  controls: { ...rowControls, state: control.state(["delete-confirmation", "deleting", "delete-failed", "deleted"]) },
  api: filesApi,
  render: (ctx) => (
    <Table layout="bleed">
      <TableBody>
        <EntryRow
          home={out(ctx)}
          entry={entry(ctx.text("name") || filename, !ctx.on("metadata"))}
          space={homeSpace(ctx)}
          folder=""
          actions={["remove"]}
        />
      </TableBody>
    </Table>
  ),
  play: async (ctx, play) => {
    await rowMenu(play)
    await play.click("text=Delete")
    if (!ctx.is("state", "delete-confirmation")) await play.click('[role="dialog"] button[data-variant="destructive"]')
  },
})
export const upload = story({
  ...host,
  title: "Drive upload",
  height: 520,
  controls: {
    scope,
    folder: control.text("Destination folder", folder),
    state: control.state(["listed", "dragging", "uploading", "uploaded", "upload-failed", "too-large"]),
    collision: control.boolean("File name already taken"),
  },
  api: filesApi,
  platform: () => ({ upload: async () => undefined }),
  render: (ctx) => (
    <Page title="Files" width="wide">
      <Upload
        space={homeSpace(ctx)}
        folder={ctx.text("folder")}
        actions={["upload"]}
        taken={new Set(ctx.on("collision") ? [ctx.text("folder") + "release-notes.md"] : [])}
        onDone={() => undefined}
      />
    </Page>
  ),
  play: (ctx, play) => fileAction(ctx, play, ctx.is("scope", "space")),
})
export const properties = story({
  ...host,
  title: "Drive file properties",
  width: 300,
  source: [root + "drive-viewer.tsx"],
  controls: { name: control.text("Path", folder + filename), metadata: control.boolean("Size and date", true) },
  render: (ctx) => (
    <div data-slot-viewer="drive">
      <Facts path={ctx.text("name")} entry={entry(ctx.text("name"), !ctx.on("metadata"))} onFolder={() => undefined} />
    </div>
  ),
})

export const breadcrumbs = story({
  title: "Drive breadcrumbs",
  section,
  at: orgRoot,
  width: 640,
  source: [root + "drive-crumbs.tsx"],
  controls: { scope, path: control.text("Folder", folder), last: control.text("Selected item", "Review notes") },
  render: (ctx) => (
    <DriveCrumbs home={out(ctx)} space={space} folder={ctx.text("path")} last={ctx.text("last") || undefined} />
  ),
})
export const link = story({
  title: "Drive navigation link",
  section,
  at: orgRoot,
  source: [root + "drive-link.tsx"],
  controls: {
    scope,
    page: control.select("Destination", ["files", "artifacts"]),
    name: control.text("Link label", "Planning"),
    folder: control.text("Folder", folder),
  },
  render: (ctx) => (
    <DriveLink home={out(ctx)} space={space} folder={ctx.text("folder")} page={ctx.get<"files" | "artifacts">("page")}>
      {ctx.text("name")}
    </DriveLink>
  ),
})
export const tabs = story({
  title: "Drive view switcher",
  section,
  at: orgRoot,
  source: [root + "drive-views.tsx"],
  controls: { page: control.select("Selected view", ["files", "artifacts"]) },
  render: (ctx) => <DriveViews page={ctx.get<"files" | "artifacts">("page")} space={undefined} />,
})
const previewFiles = {
  markdown: filename,
  image: "sign-off.png",
  pdf: "review.pdf",
  video: "meeting.webm",
  audio: "meeting.wav",
  spreadsheet: "estimates.xlsx",
  csv: "estimates.csv",
  document: "memo.docx",
  slides: "release.pptx",
  unknown: "release.bin",
}
const previewPath = (ctx: Ctx) =>
  (ctx.on("subfolder") ? folder : "") + previewFiles[ctx.get<keyof typeof previewFiles>("type")]
export const viewer = story({
  title: "Drive file viewer",
  section,
  at: orgRoot,
  overlay: true,
  width: 1280,
  height: 800,
  source: [root + "drive-viewer.tsx"],
  controls: {
    type: control.select("File", Object.keys(previewFiles)),
    truncated: control.boolean("Only the start is available", false, { when: { type: ["markdown", "unknown"] } }),
    data: control.data(["loaded", "loading", "missing", "failed"]),
    metadata: control.boolean("Include size and modification date", true),
    subfolder: control.boolean("In a folder", true),
    content: control.text("Markdown", notes, { multiline: true }),
  },
  api: (ctx) => {
    const reply = ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "missing")
        ? fail("NotFoundError")
        : ctx.is("data", "failed")
          ? fail(500)
          : undefined
    const assets = {
      image: screenshots.review,
      pdf: documents.pdf,
      video: documents.webm,
      audio: toneWav,
      spreadsheet: documents.xlsx,
      document: documents.docx,
      slides: documents.pptx,
      csv: () => "data:text/csv,Month%2CBudget%0AJune%2C940",
      unknown: () => "data:application/octet-stream;base64,AQID",
      markdown: () => "data:text/markdown," + encodeURIComponent(ctx.text("content")),
    }
    return {
      "GET /drive/file": reply ?? (() => driveLink(assets[ctx.get<keyof typeof assets>("type")]())),
      "GET /files/content": reply ?? {
        path: previewPath(ctx),
        mime: Drive.typeOf(previewPath(ctx)),
        encoding: ctx.is("type", "unknown") ? "base64" : "utf8",
        content: ctx.is("type", "unknown") ? "AQID" : ctx.text("content"),
        size: ctx.is("type", "unknown") ? 3 : ctx.text("content").length,
        truncated: ctx.on("truncated"),
      },
    }
  },
  render: (ctx) => {
    const path = previewPath(ctx)
    return (
      <DriveViewer
        path={path}
        space={space}
        entry={entry(path, !ctx.on("metadata"))}
        onClose={() => undefined}
        onFolder={() => undefined}
      />
    )
  },
})
