import type { FileSystemContent, FileSystemEntry, FileSystemPage } from "@ren/client"
import { after, fail, json, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast } from "./assets.js"

const engineering = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"

const contents: Readonly<Record<string, string>> = {
  "memory.md": `# Example

- We build Ren, an agent workspace for teams.
- Releases ship on Tuesdays; the changelog lives in the Growth space.
- Customers on the Enterprise plan get a shared Slack channel.
- Ask Priya Raman about billing and Marcus Chen about the brain.`,
  "glossary.md": `- **Brain**: the agent loop that serves a chat.
- **Hand**: the machine where a brain's tools run.
- **Space**: a team's chats, tasks, drive and agents.`,
  "conventions.md": `- Branch names are at most three hyphenated words.
- Commits use \`type(scope): summary\`.
- Never push to main; every change goes through a PR.`,
  "people/priya-raman.md": `- Head of finance. Owns billing and invoices.
- Prefers a short summary first, then the numbers.
- Out on Fridays in December.`,
  "people/marcus-chen.md": `- Leads the brain and the egress.
- Reviews every change to \`packages/chat\`.`,
  "people/sofia-alvarez.md": "- Runs support. Escalations go to #support-escalations.",
  "people/daniel-okafor.md": "- Design. Owns the dark mode redesign.",
  "company/mission.md": "- Make every team as fast as its best engineer.",
  "company/pricing.md": "- Team: $30 per seat per month.\n- Enterprise: annual, with SSO and audit logs.",
  "incidents/2026-11-19-webhooks.md": "- Slack deliveries were dropped for 40 minutes after a deploy. Fixed by retrying 5xx.",
}

const files = (folder: string, space: boolean): ReadonlyArray<FileSystemEntry> => {
  const inFolder = Object.keys(contents).filter((path) =>
    folder ? path.startsWith(folder) && !path.slice(folder.length).includes("/") : !path.includes("/"),
  )
  const visible = inFolder.filter((path) => (space ? path !== "glossary.md" : path !== "conventions.md"))
  return visible.map((path) => ({
    path,
    type: "file" as const,
    size: new TextEncoder().encode(contents[path] ?? "").length,
    mime: "text/markdown",
  }))
}

const entriesOf = async (ctx: Ctx, request: MockRequest): Promise<FileSystemPage> => {
  const space = request.query.get("spaceId") !== null
  const folder = request.query.get("folder") ?? ""
  const base = await recorded<FileSystemPage>(space ? `GET /files?source=memory&spaceId=${engineering}` : "GET /files?source=memory")
  const actions = ctx.is("account", "editor") ? base.actions : []
  if (ctx.is("data", "empty")) return { ...base, entries: [], actions }
  const folders = folder === "people/" ? [{ path: "people/engineering/", type: "directory" as const }] : folder ? [] : base.entries.filter((entry) => entry.type === "directory")
  const found = [...folders, ...files(folder, space)]
  const extra = Array.from({ length: ctx.number("count") }, (_unused, index) => ({
    path: `${folder}notes-${String(index + 1).padStart(3, "0")}.md`,
    type: "file" as const,
    size: 180 + index * 37,
    mime: "text/markdown",
  }))
  const renamed = found.map((entry) =>
    entry.path.endsWith("priya-raman.md") && ctx.text("name") ? { ...entry, path: `${folder}${ctx.text("name")}` } : entry,
  )
  return { ...base, entries: [...renamed, ...extra], actions }
}

const fileStates = ["file", "fileRoot", "fileEditing", "fileSaving", "fileSaveFailed", "fileLoading", "fileFailed"]

const openFile = (ctx: Ctx) => {
  const state = ctx.get("state")
  if (!fileStates.includes(state)) return undefined
  if (state === "fileRoot") return "memory.md"
  return ctx.is("folder", "people") ? "people/marcus-chen.md" : ctx.is("scope", "space") ? "conventions.md" : "glossary.md"
}

const routeOf = (ctx: Ctx) => {
  const base = ctx.is("scope", "space") ? `/spaces/${engineering}/memory` : "/settings/memory"
  const params = new URLSearchParams()
  const folder = ctx.is("folder", "people") ? "people/" : ctx.is("folder", "nested") ? "people/engineering/" : ""
  if (folder) params.set("folder", folder)
  const file = openFile(ctx)
  if (file) params.set("file", file)
  const query = params.toString()
  return query ? `${base}?${query}` : base
}

const listOf = (ctx: Ctx) =>
  ctx.is("data", "loading")
    ? pending
    : ctx.is("data", "failed")
      ? fail("UnavailableError", "The memory is not reachable right now.")
      : ctx.is("data", "offline")
        ? offline
        : (request: MockRequest) => entriesOf(ctx, request)

const readOf = (ctx: Ctx) =>
  ctx.is("state", "fileLoading")
    ? pending
    : ctx.is("state", "fileFailed")
      ? fail("NotFoundError", "No file at that path.")
      : (request: MockRequest): FileSystemContent => {
          const path = request.query.get("path") ?? ""
          const content = ctx.is("content", "long") ? `${contents[path] ?? ""}\n\n${text.paragraph}\n\n${text.url}` : (contents[path] ?? "")
          return { path, mime: "text/markdown", size: content.length, encoding: "utf8", content, truncated: false }
        }

const writeOf = (ctx: Ctx) => (request: MockRequest) => {
  const body = request.body as { readonly mode?: string; readonly path?: string } | undefined
  const state = ctx.get("state")
  if (state === "creating" || state === "fileSaving") return pending
  if (state === "exists") return fail("ConflictError", `${body?.path ?? "That file"} already exists.`)
  if (state === "createFailed") return fail("InvalidRequestError", "A path ends in .md and has no spaces at the start.")
  if (state === "fileSaveFailed") return fail("UnavailableError", "The memory is not reachable right now.")
  return after(400, json(null, 204))
}

const menuOfFirstFile = async (play: Play) => {
  await play.find('[aria-label$=" actions"]', 6000)
  await play.click('[aria-label$=" actions"]')
}

const clickText = async (play: Play, label: string, scope = "") => {
  const match = () =>
    [...document.querySelectorAll<HTMLElement>(`${scope} button, ${scope} [role=menuitem]`)].find(
      (element) => (element.textContent ?? "").trim() === label,
    )
  for (const _attempt of Array.from({ length: 60 })) {
    const found = match()
    if (found) return play.click(found)
    await play.wait(100)
  }
  throw new Error(`play: no ${label} button`)
}

export default story({
  title: "Memory files",
  section: "Settings",
  description:
    "What agents remember, at Settings › Memory (the organization) and a space's Memory tab: MemoryFiles lists the files of a folder in a FileTable with search, a New file dialog (NewMemoryFile), a Delete row menu, and opens a file in a sheet (MemoryFile) to read and edit. The list and the file come from /files with source=memory; writes go to /memory/file; what a person may do comes from the list's actions.",
  source: ["packages/app/src/components/memory-files.tsx", "packages/app/src/components/memory-file.tsx"],
  dropped:
    "The pages around it (title, tabs, the space header) are the Memory page and Space stories. Saving with Ctrl+Enter is what Save does. Delete that works only removes the row (the list refetches).",
  controls: {
    scope: control.select(
      "Memory",
      [
        { value: "org", label: "Organization (Settings › Memory)" },
        { value: "space", label: "Space (Engineering › Memory)" },
      ],
      "org",
    ),
    folder: control.select(
      "Folder",
      [
        { value: "root", label: "Top" },
        { value: "people", label: "people/ (breadcrumb)" },
        { value: "nested", label: "people/engineering/ (two crumbs)" },
      ],
      "root",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (sample rows)" },
      { value: "empty", label: "Nothing remembered yet" },
      { value: "failed", label: "Failed (Try again)" },
      { value: "offline", label: "Offline" },
    ]),
    account: control.account([
      { value: "editor", label: "Can write and delete" },
      { value: "reader", label: "Read only (no New file, no menu, no Edit)" },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "search", label: "Search with results (“p”)" },
      { value: "searchNone", label: "Search that matches nothing" },
      { value: "menu", label: "Row menu open" },
      { value: "confirm", label: "Delete: confirmation" },
      { value: "deleted", label: "Deleted (toast)" },
      { value: "deleteFailed", label: "Delete failed (toast)" },
      { value: "newFile", label: "New file dialog" },
      { value: "creating", label: "New file: creating (busy)" },
      { value: "exists", label: "New file: already exists (Open it)" },
      { value: "createFailed", label: "New file: invalid path" },
      { value: "file", label: "File open in the sheet" },
      { value: "fileRoot", label: "memory.md open (In every chat note)" },
      { value: "fileEditing", label: "File: editing" },
      { value: "fileSaving", label: "File: saving" },
      { value: "fileSaveFailed", label: "File: save failed (toast)" },
      { value: "fileLoading", label: "File: loading" },
      { value: "fileFailed", label: "File: not found (Try again)" },
    ]),
    content: control.select(
      "File content",
      [
        { value: "short", label: "A few lines" },
        { value: "long", label: "Long paragraph and URL" },
      ],
      "short",
      { group: "Content" },
    ),
    name: control.text("A file's name", "", { help: "Replaces priya-raman.md in people/ (empty: keep it)." }),
    count: control.quantity("More files", 0, [0, 3, 60, 500], { help: "Notes files added after the folder's own." }),
  },
  presets: [
    { label: "Space memory", values: { scope: "space" } },
    { label: "People folder", values: { folder: "people" } },
    { label: "Long file name", values: { folder: "people", name: `${text.unbreakable}.md` }, width: 760 },
    { label: "Right-to-left file name", values: { folder: "people", name: `${shape.rtl}.md` } },
    { label: "Read only, file open", values: { account: "reader", state: "file" } },
  ],
  route: routeOf,
  api: (ctx) => ({
    "GET /files": listOf(ctx),
    "GET /files/content": readOf(ctx),
    "PUT /memory/file": writeOf(ctx),
    "DELETE /files": ctx.is("state", "deleteFailed")
      ? fail("ForbiddenError", "Only admins can delete memory.")
      : () => after(400, json(null, 204)),
  }),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || state === "file" || state === "fileRoot" || state === "fileLoading" || state === "fileFailed") return
    if (state === "search" || state === "searchNone") {
      const input = await play.find('input[aria-label^="Search"]', 6000)
      return play.type(state === "search" ? "p" : "no file is called this", input)
    }
    if (state === "menu" || state === "confirm" || state === "deleted" || state === "deleteFailed") {
      await menuOfFirstFile(play)
      if (state === "menu") return
      await clickText(play, "Delete", "[role=menu]")
      await play.find("[data-dialog=confirm]")
      if (state === "confirm") return
      await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
      return holdToast(play)
    }
    if (state === "newFile" || state === "creating" || state === "exists" || state === "createFailed") {
      await clickText(play, "New file")
      const input = await play.find("#memory-path")
      if (state === "newFile") return
      await play.type(state === "exists" ? "memory.md" : state === "createFailed" ? " notes" : "people/hannah-weiss.md", input)
      await clickText(play, "Create file", "[role=dialog]")
      return
    }
    await play.find("[data-slot=sheet-content]", 6000)
    await clickText(play, "Edit", "[data-slot=sheet-content]")
    if (state === "fileEditing") return
    const area = await play.find("[data-slot=sheet-content] textarea")
    await play.type(`${(area as HTMLTextAreaElement).value}\n- Moved the weekly sync to Thursdays.`, area)
    await clickText(play, "Save", "[data-slot=sheet-content]")
    if (state === "fileSaveFailed") await holdToast(play)
  },
})
