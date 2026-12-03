import type { ChannelPlaceInfo } from "@ren/client"
import { SpaceChannelsTab } from "../../../../src/features/spaces/space-channels.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { fail, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { install, mapping } from "../settings-connect/channel-data.js"
import { ids } from "../spaces-core/shape.js"
const at = `/spaces/${ids.engineering}/channels`,
  section = "Spaces",
  source = ["packages/app/src/features/spaces/space-channels.tsx"]
const provider = control.select("Provider", ["slack", "github"]),
  count = control.quantity("Linked channels", 2, [0, 1, 2, 35]),
  name = control.text("Workspace", "Northwind engineering"),
  place = control.text("Channel name", "release-planning")
const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, pageSize: 100 })
function api(ctx: Ctx) {
  const connected = install(ctx)
  const links = Array.from({ length: ctx.values.count === undefined ? 1 : ctx.number("count") }, (_, i) =>
    mapping(ctx, i),
  )
  const free: ChannelPlaceInfo = {
    id: "release-news",
    name: "release-news",
    private: ctx.on("private"),
    anyoneCanWrite: true,
    mapping: null,
  }
  const taken: ChannelPlaceInfo = {
    ...free,
    id: "build-status",
    name: "build-status",
    mapping: { ...mapping(ctx), space: { id: ids.growth, name: "Growth" } },
  }
  return {
    "GET /channel-installs": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail(500)
        : page(ctx.is("places", "no-provider") ? [] : [connected]),
    "GET /channel-mappings": () => page(links),
    "GET /channel-places": ctx.is("places", "loading")
      ? pending
      : ctx.is("places", "failed")
        ? fail(500)
        : page(ctx.is("places", "empty") ? [] : ctx.is("places", "taken") ? [taken] : [free, taken]),
    "POST /channel-mappings": (req: MockRequest) => {
      if (ctx.is("state", "saving")) return pending
      if (ctx.is("state", "save-failed")) return fail("ConflictError", "Another space linked this channel.")
      const found =
        req.body && typeof req.body === "object" && "place" in req.body && req.body.place === taken.id ? taken : free
      const result = { ...mapping(ctx, links.length), place: found.id, placeName: found.name }
      links.push(result)
      return result
    },
    "POST /channel-mappings/:id/remove": (r: MockRequest) => {
      if (ctx.is("state", "removing")) return pending
      if (ctx.is("state", "remove-failed")) return fail("ForbiddenError")
      const i = links.findIndex((x) => x.id === r.params.id)
      return i < 0 ? fail("NotFoundError") : links.splice(i, 1)[0]
    },
  }
}
const props = {
  section,
  at,
  width: 820,
  source,
  controls: {
    provider,
    count,
    name,
    place,
    data: control.data(["loaded", "loading", { value: "failed", label: "Request failed", throws: true }]),
  },
  api,
}
export const table = story({ ...props, title: "Space channels table", render: () => <SpaceChannelsTab /> })
const route = { section, route: () => at, source, api }
export default story({
  ...route,
  title: "Space channels page",
  source: ["packages/app/src/routes/_authed/_shell/spaces/$spaceId/channels.tsx"],
  controls: { ...props.controls, state: control.state(["view", "search", "menu"]) },
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded")) return
    if (ctx.is("state", "search")) await play.type("zz-no-match", 'input[aria-label="Search channels"]')
    if (ctx.is("state", "menu") && ctx.number("count")) await play.click('tbody button[aria-haspopup="menu"]')
  },
})
export const add = story({
  ...route,
  title: "Add channels to space dialog",
  controls: {
    provider,
    name,
    place,
    private: control.boolean("Private channel"),
    places: control.data(["available", "taken", "empty", "no-provider", "loading", "failed"]),
    state: control.state(["open", "search", "select", "move", "saving", "save-failed", "saved"]),
  },
  play: async (ctx, play) => {
    await play.click("text=Add channel")
    await play.find("[role=dialog]")
    if (ctx.is("state", "open") || ctx.is("places", "no-provider")) return
    if (ctx.is("state", "search")) return play.type("zz-no-match", "[role=dialog] input")
    if (ctx.is("places", "empty", "loading", "failed")) return
    if (ctx.is("state", "move") || ctx.is("places", "taken")) {
      await play.click("[role=dialog] button[aria-expanded]")
      await play.click('[role=option][data-value*="build-status"]')
    } else await play.click("[role=dialog] [role=option]")
    if (ctx.is("state", "saving", "save-failed", "saved"))
      await play.click("[role=dialog] [data-slot=dialog-footer] button:last-child")
  },
})
export const unlink = story({
  ...route,
  title: "Unlink space channel dialog",
  controls: { provider, name, place, state: control.state(["confirm", "removing", "remove-failed", "removed"]) },
  play: async (ctx, play) => {
    await play.click('tbody button[aria-haspopup="menu"]')
    await play.click("text=Unlink")
    if (!ctx.is("state", "confirm")) await play.click("[data-dialog=confirm] button[data-variant=destructive]")
  },
})
