import { useState } from "react"
import type {
  EnvironmentProviderInfo,
  EnvironmentTemplateBuildStatus,
  EnvironmentTemplateInfo,
  JsonValue,
  SpaceInfo,
} from "@ren/client"
import { ConfigFields } from "../../../../src/features/environments/config-fields.js"
import type { Config } from "../../../../src/features/environments/environment-form.js"
import { EnvironmentsSettingsPage } from "../../../../src/features/environments/environments-page.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { paged } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const section = "Settings",
  at = "/settings/machines",
  source = ["packages/app/src/features/environments/environments-page.tsx"]
const spaceIds = ["spc_01M8BC4QA84ZWS2AFJ95WW89GK", "spc_01M8BC4VS2E1BTKTDVAC5EYN72"]
const release = "Release tools",
  message = "Package install timed out while preparing the build image."
const limited = {
  type: "limited",
  allowPackageManagers: true,
  allowMcpServers: false,
  allowedHosts: ["packages.example.com"],
} as const
const states = ["ready", "queued", "building", "failed"] as const
function template(ctx: Ctx, i: number, status: EnvironmentTemplateBuildStatus): EnvironmentTemplateInfo {
  return {
    id: `tpl_01M8ZZZZZZZZZZZZZZZZZZZ${String(i).padStart(3, "0")}`,
    organizationId: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
    name: (ctx.text("name") || release) + (i ? ` ${i + 1}` : ""),
    description: null,
    provider: "e2b",
    config: { cpuCount: 2, memoryMiB: 4096, packages: { apt: ["git", "jq"] } },
    sessionsPerEnvironment: 8,
    networking: ctx.on("limited") ? { ...limited, allowedHosts: [...limited.allowedHosts] } : { type: "unrestricted" },
    buildStatus: status,
    image: status === "ready" ? "workbench-image" : null,
    buildError: status === "failed" ? ctx.text("error") || message : null,
    createdAt: "2026-11-23T09:00:00Z",
    updatedAt: "2026-11-27T12:00:00Z",
    archivedAt: null,
  }
}
function machineApi(ctx: Ctx, count = 1, status: EnvironmentTemplateBuildStatus = "ready") {
  const rows = Array.from({ length: count }, (_, i) =>
    template(ctx, i, ctx.is("status", "mixed") ? states[i % states.length]! : status),
  )
  const change = (action: (req: MockRequest) => unknown) => (req: MockRequest) =>
    ctx.is("state", "saving", "retrying")
      ? pending
      : ctx.is("state", "failed", "retry-failed")
        ? fail("UnavailableError", "The machine provider did not respond.")
        : action(req)
  const spaces = spaceIds.slice(0, ctx.number("spaces")).map((id, i) => ({ id, name: i ? "Growth" : "Engineering" }))
  return {
    "GET /environment-providers": async () =>
      ctx.is("providers", "loading")
        ? pending
        : ctx.is("providers", "missing")
          ? []
          : (await recorded<EnvironmentProviderInfo[]>("GET /environment-providers")).map((p) => ({
              ...p,
              canLimitHosts: !ctx.is("network", "unsupported"),
            })),
    "GET /environment-templates": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail(500)
        : (req: MockRequest) => paged(req, { items: rows, total: rows.length, page: 1, pageSize: 100 }, rows),
    "POST /environment-templates": change((req) => {
      const item = template(ctx, rows.length, "queued")
      if (req.body && typeof req.body === "object" && "name" in req.body) item.name = String(req.body.name)
      rows.push(item)
      return item
    }),
    "PATCH /environment-templates/:id": change((req) => {
      const item = rows.find((r) => r.id === req.params.id)
      if (item && req.body && typeof req.body === "object" && "name" in req.body) item.name = String(req.body.name)
      return item
    }),
    "DELETE /environment-templates/:id": change(
      (req) =>
        rows.splice(
          rows.findIndex((item) => item.id === req.params.id),
          1,
        )[0],
    ),
    "POST /environment-templates/:id/retryBuild": change(() => {
      const first = rows[0]!
      first.buildError = null
      first.buildStatus = "queued"
      return first
    }),
    "POST /environment-templates/:id/affectedSpaces": { spaces },
    "POST /spaces/:id/shutdown": (req: MockRequest) =>
      ctx.is("state", "saving")
        ? pending
        : ctx.is("state", "failed") || (ctx.is("state", "partial") && req.params.id === spaceIds[1])
          ? fail("UnavailableError", "The provider did not confirm shutdown.")
          : recorded<SpaceInfo>(`GET /spaces/${req.params.id}`),
  }
}
async function menu(ctx: Ctx, play: Play, option?: string) {
  await play.click(`text=Actions for ${ctx.text("name") || release}`)
  if (option) await play.click(`text=${option}`)
}
const page = () => <EnvironmentsSettingsPage />
const dialog = { section, at, source, overlay: true, width: 1000, height: 840, render: page } as const
const name = control.text("Machine name", release)
export default story({
  title: "Machines settings page",
  section,
  source: [...source, "packages/app/src/routes/_authed/_shell/settings/_admin/machines.tsx"],
  controls: {
    data: control.data(["loaded", "loading", "failed"]),
    providers: control.data(["available", "loading", "missing"], "available", { label: "Providers" }),
    status: control.select("Build status", ["mixed", ...states]),
    name,
    limited: control.boolean("Limited network"),
    count: control.quantity("Machines", 4, [0, 1, 4, 40]),
    state: control.state(["view", "search-no-match", "row-menu"], "view", { when: { data: ["loaded"] } }),
  },
  route: () => at,
  api: (ctx) =>
    machineApi(
      ctx,
      ctx.number("count"),
      ctx.is("status", "mixed") ? "ready" : ctx.get<EnvironmentTemplateBuildStatus>("status"),
    ),
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded")) return
    if (ctx.is("state", "search-no-match")) await play.type("zz-no-match", 'input[aria-label="Search machines"]')
    if (ctx.is("state", "row-menu") && ctx.number("count")) await menu(ctx, play)
  },
})
function editor(edit: boolean) {
  return story({
    ...dialog,
    title: edit ? "Edit machine dialog" : "Create machine dialog",
    controls: {
      name,
      network: control.select("Network", ["unrestricted", "limited", "unsupported"]),
      state: control.state(
        edit
          ? ["form", "dirty", "saving", "failed", "done"]
          : ["form", "dirty", "provider-menu", "required-name", "saving", "failed", "done"],
      ),
    },
    api: (ctx) => machineApi(ctx),
    play: async (ctx, play) => {
      if (edit) await menu(ctx, play, "Edit")
      else {
        const trigger = await play.find("text=Create machine")
        for (let attempt = 0; trigger.matches(":disabled") && attempt < 80; attempt++) await play.wait(50)
        await play.click(trigger)
      }
      await play.find("#environment-name")
      if (ctx.is("state", "provider-menu")) {
        await play.click('[aria-label="Provider"]')
        return
      }
      if (ctx.is("network", "limited")) {
        await play.click("#networking-limited")
        await play.type("packages.example.com", "#networking-hosts")
      }
      if (ctx.is("state", "form")) return
      if (!ctx.is("state", "required-name"))
        await play.type(edit ? "Release tools v2" : ctx.text("name") || release, "#environment-name")
      if (!ctx.is("state", "dirty")) await play.click('[role="dialog"] button[type="submit"]')
    },
  })
}
export const create = editor(false)
export const edit = editor(true)
export const build = story({
  ...dialog,
  title: "Machine build failure",
  controls: {
    name,
    error: control.text("Build log", message, { multiline: true }),
    state: control.state(["details", "retrying", "retry-failed"]),
  },
  api: (ctx) => machineApi(ctx, 1, "failed"),
  play: async (ctx, play) => {
    await play.click(ctx.is("state", "details") ? "text=Details" : "text=Retry build")
  },
})
export const archive = story({
  ...dialog,
  title: "Archive machine dialog",
  controls: { name, state: control.state(["form", "saving", "failed", "done"]) },
  api: (ctx) => machineApi(ctx),
  play: async (ctx, play) => {
    await menu(ctx, play, "Archive")
    if (!ctx.is("state", "form")) await play.click("text=Archive machine")
  },
})
export const shutdown = story({
  ...dialog,
  title: "Shut down machine spaces dialog",
  controls: {
    name,
    spaces: control.quantity("Affected spaces", 2, [0, 1, 2]),
    state: control.state(["form", "saving", "failed", "partial", "done"]),
  },
  presets: [{ label: "One space fails", values: { spaces: 2, state: "partial" } }],
  api: (ctx) => machineApi(ctx),
  play: async (ctx, play) => {
    await menu(ctx, play, "Shut down spaces")
    if (!ctx.is("state", "form") && ctx.number("spaces"))
      await play.click('[role="dialog"] [data-slot="dialog-footer"] button:last-child')
  },
})

const shapes = {
  enum: { type: "number", enum: [1, 2, 4], title: "CPUs" },
  number: { type: "integer", title: "Memory (MiB)" },
  text: { type: "string", title: "Image label" },
  list: { type: "array", title: "Packages", examples: [["git", "jq"]] },
  object: { type: "object", title: "Packages", properties: { apt: { type: "array", title: "APT packages" } } },
} satisfies Record<string, JsonValue>
type Shape = keyof typeof shapes
const examples: Record<Shape, JsonValue> = {
  enum: 2,
  number: 4096,
  text: "release-tools",
  list: ["git", "jq"],
  object: { apt: ["git", "jq"] },
}
function ConfigPreview({ ctx }: { ctx: Ctx }) {
  const shape = ctx.get<Shape>("part")
  const [value, setValue] = useState<Config>(() => (ctx.on("populated") ? { setting: examples[shape] } : {}))
  return (
    <ConfigFields
      document={{
        schema: { type: "object", properties: { setting: { $ref: "#/$defs/Setting" } } },
        $defs: { Setting: { ...shapes[shape], description: ctx.text("description") } },
      }}
      value={value}
      disabled={ctx.on("disabled")}
      onChange={setValue}
    />
  )
}
export const config = story({
  title: "Machine configuration fields",
  section,
  width: 440,
  source: ["packages/app/src/features/environments/config-fields.tsx"],
  controls: {
    part: control.select(
      "Field",
      Object.entries(shapes).map(([value, node]) => ({ value, label: `Machine ${value} field · ${node.title}` })),
    ),
    populated: control.boolean("Show saved value", true),
    description: control.text("Help text", "Applied when the next machine starts."),
    disabled: control.boolean("Disabled"),
    open: control.boolean("Open choices", false, { when: { part: ["enum"], disabled: [false] } }),
  },
  render: (ctx) => <ConfigPreview key={`${ctx.get("part")}-${ctx.on("populated")}`} ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("part", "enum") && ctx.on("open") && !ctx.on("disabled")) await play.click('[aria-label="CPUs"]')
  },
})
