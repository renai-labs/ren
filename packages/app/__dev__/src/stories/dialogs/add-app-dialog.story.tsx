import { useState } from "react"
import { AddAppDialog } from "../../../../src/components/add-app-dialog.js"
import { after, fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { many, paged, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, ids } from "./shared.js"

const registry = "GET /app-registry?page=1&pageSize=100"

interface RegistryApp {
  id: string
  name: string
  description: string
  managed?: boolean
}
interface RegistryPage {
  items: RegistryApp[]
  page: number
  pageSize: number
  total: number
}

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics],
} as const

async function catalog(request: MockRequest, ctx: Ctx) {
  const body = await recorded<RegistryPage>(registry)
  const managedFirst = [...body.items.filter((app) => app.managed), ...body.items.filter((app) => !app.managed)]
  const replaced = names[ctx.get<keyof typeof names>("names")]
  const all = many(managedFirst, ctx.number("apps")).map((app, index) => ({
    ...app,
    ...(replaced ? { name: replaced[index % replaced.length]!, description: index % 2 ? text.sentences : text.url } : {}),
  }))
  const search = (request.query.get("search") ?? "").toLowerCase()
  const found = search ? all.filter((app) => `${app.name} ${app.description}`.toLowerCase().includes(search)) : all
  return paged(request, body, found)
}

function Dialog(props: { space: string; controlled: boolean }) {
  const [open, setOpen] = useState(true)
  const space = { id: ids.engineering, name: props.space }
  return props.controlled ? (
    <AddAppDialog space={space} added={new Set()} open={open} onOpenChange={setOpen} onPick={() => setOpen(false)} />
  ) : (
    <div className="p-10">
      <AddAppDialog space={space} added={new Set()} onPick={() => undefined} />
    </div>
  )
}

export default story({
  title: "Add apps dialog",
  section: "Dialogs and sheets",
  description:
    "The dialog that adds apps to a space, from the space's Apps tab and the composer's apps button: a search over the organization's own apps (GET /apps) and the catalog (GET /app-registry, 30 a page), with Add on each row (Ren-credit apps are added at once with POST /app-profiles; the others open their connect dialog) and Create app at the foot.",
  source: ["packages/app/src/components/add-app-dialog.tsx"],
  dropped:
    "Account: the dialog checks no role. Picking a non-credit app hands it to the caller's connect dialog (Profile dialog story). Create app opens the Custom app dialog, which has its own story.",
  overlay: true,
  width: 960,
  height: 720,
  controls: {
    mode: control.select(
      "Opened by",
      [
        { value: "controlled", label: "The caller (Apps tab, composer)" },
        { value: "trigger", label: "Its own Add app button (closed)" },
      ],
      "controlled",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (sample rows)" },
      { value: "empty", label: "The space has every app" },
      {
        value: "failed",
        label: "Catalog failed to load",
        note: "No error state: a failed catalog reads “Engineering has every app”.",
      },
      { value: "offline", label: "Offline", note: "Same as failed: “… has every app”." },
    ]),
    state: control.state([
      { value: "open", label: "Open" },
      { value: "search", label: "Search with results (“git”)" },
      { value: "noMatch", label: "Search that matches nothing" },
      { value: "adding", label: "Add a Ren-credit app: still adding" },
      { value: "added", label: "Ren-credit app added (toast)" },
      { value: "addFailed", label: "Ren-credit app failed (toast)" },
      { value: "more", label: "Scrolled to the end (Load more)" },
      { value: "create", label: "Create app (opens the custom app dialog)" },
    ]),
    apps: control.quantity("Catalog apps", 360, [0, 1, 8, 30, 360]),
    names: control.select(
      "App names",
      [
        { value: "recorded", label: "Recorded" },
        { value: "long", label: "Long and unbreakable" },
        { value: "scripts", label: "Right-to-left, CJK, emoji" },
      ],
      "recorded",
      { group: "Content" },
    ),
    space: control.text("Space name", "Engineering"),
  },
  presets: [
    {
      label: "Long names",
      values: { names: "long" },
      note: "An unbreakable app name is cut at the Ren credits column with no ellipsis; a URL caption truncates after its first segment.",
    },
    {
      label: "Long space name",
      values: { space: text.sentences },
      note: "The title wraps over several lines; the list keeps the rest of the fixed height.",
    },
    { label: "Right-to-left", values: { names: "scripts", space: shape.rtl } },
    { label: "Phone width", values: {}, width: 390 },
  ],
  api: (ctx) => ({
    "GET /app-registry": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail("UnavailableError", "The catalog is unavailable.")
        : ctx.is("data", "offline")
          ? offline
          : ctx.is("data", "empty")
            ? { items: [], page: 1, pageSize: 30, total: 0 }
            : (request: MockRequest) => catalog(request, ctx),
    "GET /apps": ctx.is("data", "loading") ? pending : { items: [], page: 1, pageSize: 100, total: 0 },
    "POST /app-profiles": ctx.is("state", "adding")
      ? pending
      : ctx.is("state", "addFailed")
        ? () => after(300, fail("ConflictError", "This space already has an account for this app."))
        : async () => {
            const page = await recorded<{ items: unknown[] }>("GET /app-profiles?page=1&pageSize=100")
            return after(300, page.items[0])
          },
  }),
  render: (ctx) => <Dialog space={ctx.text("space")} controlled={ctx.is("mode", "controlled")} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (ctx.is("mode", "trigger") || state === "open") return
    const search = await play.find('input[aria-label="Search apps"]')
    if (state === "search") return play.type("git", search)
    if (state === "noMatch") return play.type("no app is called this", search)
    if (state === "create") return play.click("text=Create app")
    if (!ctx.is("data", "loaded")) return
    if (state === "more") {
      await play.find('[data-part="results"] [data-slot="item"]', 6000)
      const list = document.querySelector<HTMLElement>('[data-part="results"]')
      list?.scrollTo({ top: list.scrollHeight })
      return
    }
    await play.click(await play.find('[aria-label^="Add "][aria-label$=" to ' + ctx.text("space") + '"]', 6000))
    if (state === "added" || state === "addFailed") await holdToast(play)
  },
})
