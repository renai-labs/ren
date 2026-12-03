import type { SpaceSettingsInfo } from "@ren/client"
import { fail, json, offline, pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { spacesOf, spaceList } from "../shell/mock.js"
import { ids, repositoryListing, typeInComposer } from "./composer-shape.js"

const artifact = { id: "art_01M8BCZZ4N4ZJ9T6Y0QH7VKP2M", name: "Q4 board deck" }

function routeOf(ctx: Ctx) {
  const params = new URLSearchParams()
  if (ctx.is("where", "space")) params.set("spaceId", ids.engineering)
  if (ctx.is("where", "prompt")) {
    params.set("spaceId", ids.engineering)
    params.set("prompt", ctx.text("prompt"))
  }
  if (ctx.is("where", "artifact")) {
    params.set("spaceId", ids.engineering)
    params.set("artifact", artifact.id)
    params.set("artifactName", ctx.text("artifactName"))
    params.set("prompt", `Edit @${ctx.text("artifactName")}`)
  }
  const query = params.toString()
  return query ? `/?${query}` : "/"
}

const references = [
  {
    alias: "ren",
    repository: "https://github.com/renai-labs/ren",
    branch: "main",
    description: "The product monorepo.",
  },
  { alias: "billing", repository: "https://github.com/renai-labs/billing", description: "Usage export and invoices." },
]

export default story({
  title: "New chat (home)",
  section: "Chat",
  description:
    "The page at / where a chat starts: Ren's mark, the space it will work in (remembered, or ?spaceId=), the space's repositories, and the composer with the model picker and the send pill (Send, or start in the background). The spaces come from GET /spaces, the models from GET /sessions/:id/models, the repositories from the space's settings; sending creates the chat (POST /sessions) and opens it.",
  source: ["packages/app/src/routes/_authed/_shell/index.tsx", "packages/app/src/features/session/home-page.tsx"],
  dropped:
    "Account: the page reads no role (who may add a repository is in the Repositories picker story). Not found / no access: the route has no params to miss; a ?spaceId= the viewer has not joined falls back to the first space. The composer's own states are in the Composer story. A failed space list throws to the shell (App shell story).",
  controls: {
    where: control.select(
      "Opened from",
      [
        { value: "home", label: "New chat (/)" },
        { value: "space", label: "A space's New chat (?spaceId=)" },
        { value: "prompt", label: "A prefilled prompt (?prompt=)" },
        { value: "artifact", label: "Edit an artifact (@ mention, ?artifact=)" },
      ],
      "home",
    ),
    data: control.data(
      [
        { value: "loaded", label: "Loaded" },
        { value: "spaces", label: "Spaces loading" },
        { value: "models", label: "Models loading (send waits)" },
        { value: "modelsFailed", label: "Models failed to load" },
        { value: "none", label: "No space joined (cannot send)" },
        { value: "offline", label: "Offline (models)" },
      ],
      "loaded",
    ),
    remembered: control.select(
      "Remembered space",
      [
        { value: "none", label: "None (first space)" },
        { value: "engineering", label: "Engineering" },
      ],
      "engineering",
      { group: "Preferences" },
    ),
    background: control.select(
      "Home background",
      [
        { value: "default", label: "Default" },
        { value: "artwork", label: "Artwork" },
      ],
      "default",
      { group: "Preferences" },
    ),
    repositories: control.feature(
      "Repositories",
      [
        { value: "some", label: "The space has repositories" },
        { value: "none", label: "None (no picker)" },
      ],
      "some",
    ),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "typed", label: "Typed a message" },
        { value: "space", label: "Space menu open" },
        { value: "repositories", label: "Repositories palette open" },
        { value: "background", label: "Started in the background (toast)" },
        { value: "backgroundFailed", label: "Background start failed (toast, draft back)" },
        { value: "sent", label: "Sent: opens the new chat" },
        { value: "sendFailed", label: "Send failed: back home (toast)" },
      ],
      "rest",
    ),
    spaces: control.quantity("Spaces joined", 6, [1, 6, 40]),
    prompt: control.text("Prefilled prompt", "Summarise last week's support tickets by customer", {
      when: { where: ["prompt"] },
    }),
    artifactName: control.text("Artifact title", artifact.name, { when: { where: ["artifact"] } }),
    message: control.text("Typed message", "Draft the Q1 roadmap from the planning notes", {
      when: { state: ["typed", "background", "backgroundFailed", "sent", "sendFailed"] },
    }),
  },
  presets: [
    { label: "Space menu, 40 spaces", values: { state: "space", spaces: 40 } },
    { label: "Long prefilled prompt", values: { where: "prompt", prompt: text.paragraph } },
    { label: "Long artifact title", values: { where: "artifact", artifactName: text.sentences } },
    { label: "Phone width", values: { state: "typed" }, width: 390 },
    { label: "Right-to-left message", values: { state: "typed", message: shape.rtl } },
    { label: "Artwork background", values: { background: "artwork" } },
  ],
  route: routeOf,
  storage: (ctx) => ({
    "chat.home-space.v1": ctx.is("remembered", "engineering") ? ids.engineering : null,
    "appearance.new-chat-background.v1": ctx.get("background"),
  }),
  api: (ctx) => ({
    [spaceList]: ctx.is("data", "spaces")
      ? pending
      : async () => {
          const body = await spacesOf({ joined: ctx.number("spaces") })
          if (!ctx.is("data", "none")) return body
          const items = body.items.map((space) => ({ ...space, membershipId: null }))
          return { ...body, items }
        },
    "GET /space-settings/:id": async (request: { readonly params: Readonly<Record<string, string>> }) => {
      const body = await recorded<SpaceSettingsInfo>(`GET /space-settings/${ids.engineering}`)
      return {
        ...body,
        id: request.params["id"] ?? body.id,
        settings: { ...body.settings, references: ctx.is("repositories", "some") ? references : [] },
      }
    },
    "GET /repositories": repositoryListing,
    "POST /spaces/:id/chat/prepare": () => json(null, 204),
    ...(ctx.is("data", "models") ? { "GET /sessions/:id/models": pending } : {}),
    ...(ctx.is("data", "modelsFailed")
      ? { "GET /sessions/:id/models": () => fail(500, "Models are unavailable right now.") }
      : {}),
    ...(ctx.is("data", "offline") ? { "GET /sessions/:id/models": offline } : {}),
    "POST /sessions": ctx.is("state", "backgroundFailed", "sendFailed")
      ? () => fail("ForbiddenError", "You are no longer a member of this space.")
      : ctx.is("state", "sent")
        ? pending
        : async () => recorded(`GET /sessions/${ids.chat}`),
  }),
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "rest") return
    await play.find("[data-slot=composer] textarea", 10_000)
    if (state === "space") return play.click("[data-composer-part=header] button")
    if (state === "repositories") return play.click('[aria-label^="Repositories: "]')
    await typeInComposer(play, ctx.text("message"))
    if (state === "typed") return
    await play.find('[data-composer-part=model][aria-haspopup="dialog"]', 10_000)
    await play.wait(300)
    await play.focus("[data-slot=composer] textarea")
    await play.press(state === "background" || state === "backgroundFailed" ? "Control+Enter" : "Enter")
    if (state === "sent") return
    await play.hover(await play.find("[data-sonner-toast]", 12_000))
  },
})
