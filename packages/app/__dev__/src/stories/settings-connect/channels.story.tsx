import { install, mapping, trigger } from "./channel-data.js"
import type { ChannelProvider, SpaceInfo } from "@ren/client"
import { MappingDialog } from "../../../../src/features/channels/mapping-dialog.js"
import { MappingsTable } from "../../../../src/features/channels/mappings-table.js"
import { Channels } from "../../../../src/lib/channels.js"
import { useRecorded } from "../../kit/data.js"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"

const spaceId = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const section = "Settings"
const at = "/settings/channels"
const root = "packages/app/src/features/channels/"
const routes = "packages/app/src/routes/_authed/_shell/settings/channels/"
const provider = control.select("Provider", ["slack", "github", "linear"])
const access = control.account(["manager", "viewer"])
const name = control.text("Workspace name", "Northwind Engineering")
const page = <T,>(items: T[]) => ({ items, page: 1, pageSize: 100, total: items.length })
const baseApi = (ctx: Ctx) => ({
  "GET /channel-installs": ctx.is("data", "loading")
    ? pending
    : ctx.is("data", "failed")
      ? fail(500)
      : page(ctx.is("data", "unavailable", "offered") ? [] : [install(ctx)]),
  "GET /channel-providers": {
    items: ctx.is("data", "unavailable") ? [] : [{ id: ctx.get("provider"), triggers: [trigger] }],
  },
  "GET /channel-mappings": ctx.is("state", "mappings-loading")
    ? pending
    : ctx.is("state", "mappings-failed")
      ? fail(500)
      : page(Array.from({ length: ctx.number("count") }, (_, i) => mapping(ctx, i))),
  "GET /channel-places": page([{ id: "release-room", name: "release-room" }]),
  "POST /channel-installs/start": ctx.is("state", "connecting") ? pending : fail("UnavailableError"),
  "POST /channel-installs/:id/remove": pending,
})
export const channelList = story({
  title: "Channels settings",
  section,
  source: [root + "channels-page.tsx", routes + "index.tsx"],
  route: () => at,
  controls: {
    provider,
    name,
    access,
    data: control.data(["connected", "offered", "unavailable", "loading", "failed"]),
  },
  api: baseApi,
})
export const providerPage = story({
  title: "Channel provider settings",
  section,
  source: [root + "channel-provider-page.tsx", routes + "$provider.tsx"],
  route: (ctx) =>
    `${at}/${ctx.get("provider")}${ctx.is("state", "add") ? "?add=true" : ctx.is("state", "edit") ? `?edit=${mapping(ctx).id}` : ctx.is("state", "no-match") ? "?q=zz-no-match" : ctx.is("state", "callback-error") ? "?error=Sign-in%20was%20cancelled" : ""}`,
  controls: {
    provider,
    name,
    access,
    data: control.data(["connected", "offered", "unavailable", "loading", "failed"]),
    state: control.state([
      "view",
      "no-match",
      "add",
      "edit",
      "mappings-loading",
      "mappings-failed",
      "disconnect",
      "connecting",
      "connect-failed",
      "callback-error",
    ]),
    count: control.quantity("Linked places", 3, [0, 1, 3, 14]),
    place: control.text("Linked place", "release-planning"),
  },
  api: baseApi,
  play: async (ctx, play) => {
    if (ctx.is("data", "connected") && ctx.is("access", "manager") && ctx.is("state", "disconnect"))
      await play.click(`text=Disconnect ${Channels.byId[ctx.get<ChannelProvider>("provider")].title}`)
    if (ctx.is("data", "offered") && ctx.is("state", "connecting", "connect-failed"))
      await play.click(`text=Connect ${Channels.byId[ctx.get<ChannelProvider>("provider")].title}`)
  },
})
export const table = story({
  title: "Linked channel mappings",
  section,
  source: [root + "mappings-table.tsx"],
  at,
  width: 820,
  controls: {
    provider,
    name,
    place: control.text("Linked place", "release-planning"),
    access,
    count: control.quantity("Mappings", 3, [0, 1, 3, 30]),
    busy: control.boolean("Busy"),
    filtered: control.boolean("Filtered"),
    state: control.state(["idle", "row-menu"]),
  },
  render: (ctx) => {
    const p = Channels.byId[ctx.get<ChannelProvider>("provider")]
    return (
      <MappingsTable
        noun={p.noun}
        plural={p.plural}
        mappings={Array.from({ length: ctx.number("count") }, (_, i) => mapping(ctx, i))}
        filtered={ctx.on("filtered")}
        editableSpaceIds={ctx.is("access", "manager") ? [spaceId] : []}
        busy={ctx.on("busy")}
        onEdit={() => undefined}
        onRemove={() => undefined}
      />
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "row-menu") && ctx.is("access", "manager") && !ctx.on("busy") && ctx.number("count") > 0)
      await play.click(`text=${mapping(ctx).placeName} actions`)
  },
})
function DialogBody({ ctx }: { ctx: Ctx }) {
  const data = useRecorded<{ items: SpaceInfo[] }>("GET /spaces")
  return (
    <MappingDialog
      install={install(ctx)}
      place={{ id: "place-0", name: ctx.text("place") }}
      mapping={ctx.is("mode", "edit") ? mapping(ctx) : undefined}
      spaces={ctx.on("spaces") ? data.items : []}
      triggers={ctx.on("trigger") ? [trigger] : []}
      onClose={() => undefined}
    />
  )
}
export const mappingDialog = story({
  title: "Link channel to space dialog",
  section,
  source: [root + "mapping-dialog.tsx"],
  at,
  overlay: true,
  controls: {
    provider,
    name,
    place: control.text("Place", "release-planning"),
    mode: control.select("Mapping", ["edit", "new"]),
    spaces: control.boolean("Joined spaces", true),
    trigger: control.boolean("Trigger offered", true),
    state: control.state([
      "ready",
      "space-menu",
      "sender-menu",
      "saving",
      "save-failed",
      "members-loading",
      "members-failed",
    ]),
  },
  api: (ctx) => ({
    "POST /channel-mappings": ctx.is("state", "saving") ? pending : fail(500),
    [`GET /space-members?spaceId=${spaceId}`]: ctx.is("state", "members-loading")
      ? pending
      : ctx.is("state", "members-failed")
        ? fail(500)
        : () => recorded(`GET /space-members?page=1&pageSize=25&spaceId=${spaceId}`),
  }),
  render: (ctx) => <DialogBody ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "space-menu")) await play.click('button[aria-label="Space"]')
    if (ctx.is("mode", "new")) return
    if (ctx.is("state", "sender-menu")) await play.click('button[aria-label="Run unknown senders as"]')
    if (ctx.is("state", "saving", "save-failed")) await play.click('button[type="submit"]')
  },
})
