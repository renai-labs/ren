import type { EnvironmentProviderInfo, EnvironmentTemplateInfo, SpaceCompute, SpaceInfo } from "@ren/client"
import { SpaceComputeTab } from "../../../../src/features/environments/space-compute.js"
import { useSpace } from "../../../../src/features/spaces/use-space.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { paged } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import type { Play } from "../../kit/play.js"

const id = "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  machineId = "tpl_01M8ZZZZZZZZZZZZZZZZZZZ000",
  at = `/spaces/${id}/compute`,
  source = ["packages/app/src/features/environments/space-compute.tsx"]
const settings = {
  access: control.account(["can-edit", "read-only"]),
  scope: control.select("Brain scope", ["space", "session"]),
  brain: control.select("Brain machine", ["standard", "custom"]),
  hand: control.select("Hand", ["colocated", "remote", "none"]),
  status: control.data(["applied", "change-pending", "shutting-down", "last-shutdown-problems"]),
  limited: control.boolean("Machine restricts hosts"),
  machines: control.data(["listed", "not-listed", "loading", "failed"], "listed", { label: "Template catalog" }),
}
function computeApi(ctx: Ctx) {
  const custom: EnvironmentTemplateInfo = {
    id: machineId,
    organizationId: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
    name: "Release tools",
    description: null,
    provider: "e2b",
    config: { cpuCount: 4, memoryMiB: 4096 },
    sessionsPerEnvironment: 4,
    networking: ctx.on("limited")
      ? { type: "limited", allowPackageManagers: true, allowMcpServers: true, allowedHosts: ["packages.example.com"] }
      : { type: "unrestricted" },
    buildStatus: "ready",
    image: "workbench-image",
    buildError: null,
    createdAt: "2026-11-23T09:00:00Z",
    updatedAt: "2026-11-27T12:00:00Z",
    archivedAt: null,
  }
  const compute: SpaceCompute = {
    isPending: ctx.is("status", "change-pending"),
    shutdown: ctx.is("status", "shutting-down") ? "running" : null,
    lastShutdown: ctx.is("status", "last-shutdown-problems")
      ? {
          finishedAt: "2026-11-27T12:00:00Z",
          problems: ["The tools machine did not respond.", "The provider could not confirm the stop."],
        }
      : null,
  }
  const get = recorded<SpaceInfo>(`GET /spaces/${id}`).then(
    (base) =>
      ({
        ...base,
        canUpdate: !ctx.is("access", "read-only"),
        brainScope: ctx.is("scope", "session") ? "session" : "space",
        brain: { provider: "e2b", environmentTemplateId: ctx.is("brain", "custom") ? machineId : null },
        hand: ctx.is("hand", "remote")
          ? { placement: "remote", environmentTemplateId: machineId }
          : ctx.is("hand", "none")
            ? { placement: "none" }
            : { placement: "colocated" },
        compute,
      }) satisfies SpaceInfo,
  )
  const update: Partial<Pick<SpaceInfo, "brainScope" | "hand" | "brain" | "compute">> = {}
  const read = async () => ({ ...(await get), ...update })
  return {
    [`GET /spaces/${id}`]: read,
    "GET /brain-providers": () => recorded<EnvironmentProviderInfo[]>("GET /environment-providers"),
    "GET /environment-templates": ctx.is("machines", "loading")
      ? pending
      : ctx.is("machines", "failed")
        ? fail(500)
        : (req: MockRequest) =>
            paged(
              req,
              { items: [custom], page: 1, total: 1, pageSize: 100 },
              ctx.is("machines", "not-listed") ? [] : [custom],
            ),
    [`GET /environment-templates/${machineId}`]: custom,
    [`PATCH /spaces/${id}`]: async (req: MockRequest) => {
      if (ctx.is("outcome", "failed")) return fail("UnavailableError", "Could not apply compute settings.")
      if (ctx.is("outcome", "saving")) return pending
      if (req.body && typeof req.body === "object")
        for (const key of ["brainScope", "brain", "hand"] as const)
          if (Object.hasOwn(req.body, key)) Object.assign(update, { [key]: Reflect.get(req.body, key) })
      update.compute = { ...compute, isPending: true }
      return read()
    },
    [`POST /spaces/${id}/shutdown`]: () => {
      if (ctx.is("outcome", "failed")) return fail("UnavailableError", "No shutdown confirmation.")
      if (ctx.is("outcome", "saving")) return pending
      update.compute = { ...compute, shutdown: "running" }
      return read()
    },
  }
}
function Compute() {
  return <SpaceComputeTab space={useSpace()} />
}
const choices = {
  "scope-menu": "Brain scope",
  "provider-menu": "Brain provider",
  "brain-menu": "Brain machine",
  "hand-menu": "Hand machine",
} as const
const state = control.state(["view", ...Object.keys(choices), "change-scope"], "view", {
  when: { access: ["can-edit"] },
})
const outcome = control.select("Save outcome", ["done", "saving", "failed"], "done", {
  when: { state: ["change-scope"], access: ["can-edit"] },
})
async function choose(ctx: Ctx, play: Play) {
  if (ctx.is("access", "read-only", "none") || ctx.is("state", "view")) return
  const change = ctx.is("state", "change-scope")
  const label = change ? "Brain scope" : choices[ctx.get<keyof typeof choices>("state")]
  await play.click(`[aria-label="${label}"]`)
  if (change) await play.click(ctx.is("scope", "session") ? "text=Per space" : "text=Per chat")
}
export default story({
  title: "Space compute settings",
  section: "Spaces",
  at,
  width: 720,
  source,
  controls: { ...settings, state, outcome },
  api: computeApi,
  render: () => <Compute />,
  play: choose,
})
export const page = story({
  title: "Space compute page",
  section: "Spaces",
  source: [...source, "packages/app/src/routes/_authed/_shell/spaces/$spaceId/compute.tsx"],
  route: () => at,
  controls: settings,
  api: computeApi,
})
export const shutdown = story({
  title: "Shut down space dialog",
  section: "Spaces",
  at,
  overlay: true,
  source,
  controls: { outcome: control.state(["confirm", "saving", "failed", "done"]) },
  api: computeApi,
  render: () => <Compute />,
  play: async (ctx, play) => {
    await play.click("text=Shut down space")
    if (!ctx.is("outcome", "confirm")) await play.click('[role="dialog"] [data-slot="dialog-footer"] button:last-child')
  },
})
