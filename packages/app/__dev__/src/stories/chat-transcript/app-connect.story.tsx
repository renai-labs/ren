import { AppConnectCard } from "../../../../src/features/session/app-connect.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { spaces } from "./chat.js"

const space = spaces.engineering

const apps = {
  linear: { id: "app_01M8BC2CM4PV33PYPRFFCD6KHD", mcp: "linear" },
  figma: { id: "app_01M8BC2C4YFB2BB4K3KT693CNG", mcp: "figma" },
  sentry: { id: "app_01M8BC2CYSRNV1Y1D26DS2HN1J", mcp: "sentry" },
} as const

type AppName = keyof typeof apps

interface Mcp {
  readonly transport: { readonly type: string }
}
interface App {
  readonly id: string
  readonly name: string
  readonly mcps: Readonly<Record<string, Mcp>> | null
}
interface Item {
  readonly item: { readonly mcp?: string }
  readonly status: string
}
interface Profile {
  readonly appId: string
  readonly items: ReadonlyArray<Item>
}

const chosen = (ctx: Ctx) =>
  ctx.number("count") > 1 ? (["linear", "figma", "sentry"] as const) : [ctx.get<AppName>("app")]

function profilesOf(ctx: Ctx, profiles: ReadonlyArray<Profile>): ReadonlyArray<Profile> {
  const ids = new Set<string>(chosen(ctx).map((name) => apps[name].id))
  const others = profiles.filter((profile) => !ids.has(profile.appId))
  const template = profiles.find((profile) => profile.items.length > 0)
  if (!template || ctx.is("status", "missing", "credits")) return others
  const status = ctx.is("status", "expired") ? "reconnect" : "ok"
  return [
    ...others,
    ...chosen(ctx).map((name) => ({
      ...template,
      appId: apps[name].id,
      items: template.items.map((item) => ({ ...item, item: { mcp: apps[name].mcp }, status })),
    })),
  ]
}

export default story({
  title: "App connect card",
  section: "Chat",
  description:
    "The card Ren puts in the chat when it needs an app it cannot use yet: the app, whether the space has it connected, and the button that opens its connection dialog. It reads the space's app profiles (GET /spaces/:id/profiles) and the app (GET /apps/:id); the transcript shows one per app_request_connect step.",
  source: ["packages/app/src/features/session/app-connect.tsx"],
  dropped:
    "Account: the card is the same for every member; the dialog decides what they may change. An app the catalog no longer has renders nothing, and so does a chat with no space.",
  width: 640,
  controls: {
    status: control.select(
      "Connection",
      [
        { value: "missing", label: "Not connected: Connect" },
        { value: "expired", label: "Needs sign-in: Reconnect" },
        { value: "credits", label: "Managed by Ren: Use my own account" },
        { value: "connected", label: "Connected: no button" },
      ],
      "missing",
    ),
    data: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "loading", label: "Loading" },
        {
          value: "failed",
          label: "Space profiles failed",
          note: "The card treats a failed profile list as no profiles: it says Not connected even if the app is connected.",
        },
      ],
      "loaded",
    ),
    state: control.state(
      [
        { value: "rest", label: "In the chat" },
        { value: "dialog", label: "Connection dialog open" },
      ],
      "rest",
      { when: { status: ["missing", "expired", "credits"] } },
    ),
    app: control.select("App", ["linear", "figma", "sentry"], "linear"),
    verified: control.boolean("From the registry (verified)", true),
    count: control.quantity("Cards in the turn", 1, [1, 3]),
    name: control.text("App name", "", { help: "Empty: the recorded name." }),
  },
  presets: [
    { label: "Long name, narrow", values: { name: text.sentences }, width: 360 },
    { label: "Unbreakable name", values: { name: text.unbreakable }, width: 360 },
    { label: "Right-to-left", values: { name: shape.rtl } },
  ],
  api: (ctx) => ({
    "GET /spaces/:id/profiles": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail(500, "App profiles are unavailable.")
        : async (request: MockRequest) => {
            const body = await recorded<{ profiles: ReadonlyArray<Profile> }>(
              `GET /spaces/${request.params.id}/profiles`,
            )
            return { ...body, profiles: profilesOf(ctx, body.profiles) }
          },
    "GET /apps/:id": async (request: MockRequest) => {
      const app = await recorded<App>(`GET /apps/${request.params.id}`)
      const first = chosen(ctx)[0]
      const managed = ctx.is("status", "credits")
        ? {
            [`${app.name.toLowerCase()}-managed`]: {
              name: app.name,
              description: `${app.name} through Ren's account`,
              transport: { type: "managed", server: app.name.toLowerCase(), replaces: Object.keys(app.mcps ?? {})[0] },
              auth: { type: "none" },
              requiredCredentials: [],
            },
          }
        : {}
      return {
        ...app,
        name: ctx.text("name") && first && apps[first].id === app.id ? ctx.text("name") : app.name,
        organizationId: ctx.on("verified") ? null : "org_01M8A7MYPCES7RAD7Z00PF2VBV",
        mcps: { ...app.mcps, ...managed },
      }
    },
  }),
  render: (ctx) => (
    <div className="flex flex-col gap-2">
      {chosen(ctx).map((name) => (
        <AppConnectCard key={name} appId={apps[name].id} spaceId={space} onConnected={() => undefined} />
      ))}
    </div>
  ),
  play: async (ctx, play) => {
    if (!ctx.is("state", "dialog") || ctx.is("status", "connected") || !ctx.is("data", "loaded")) return
    const label = { missing: "Connect", expired: "Reconnect", credits: "Use my own account" }[
      ctx.get<"missing" | "expired" | "credits">("status")
    ]
    await play.click(`text=${label}`)
  },
})
