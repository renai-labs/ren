import { useState } from "react"
import type { ReferenceInfo, SpaceSettingsInfo } from "@ren/client"
import { RepositoriesDialog, RepositoriesPicker } from "../../../../src/features/session/repositories-picker.js"
import { after, fail, offline, pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast } from "../tasks/task-shape.js"
import { repositoryListing } from "./composer-shape.js"

const engineering = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const settingsKey = `GET /space-settings/${engineering}`

const samples: ReadonlyArray<ReferenceInfo> = [
  {
    alias: "ren",
    repository: "https://github.com/renai-labs/ren",
    branch: "main",
    description: "The product monorepo.",
  },
  { alias: "billing", repository: "https://github.com/renai-labs/billing", description: "Usage export and invoices." },
  {
    alias: "docs",
    repository: "https://github.com/renai-labs/docs",
    branch: "next",
    description: "The public docs site.",
  },
  { alias: "iron-proxy", repository: "https://github.com/renai-labs/iron-proxy", description: "The egress proxy." },
  { alias: "terraform", repository: "https://github.com/renai-labs/infra-terraform", description: "Infrastructure." },
]

const referencesOf = (ctx: Ctx): ReferenceInfo[] =>
  Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const sample = samples[index % samples.length]!
    const round = Math.floor(index / samples.length)
    if (index === 0) {
      const name = ctx.text("name") || "ren"
      const first = { ...sample, alias: name, repository: `https://github.com/renai-labs/${name}` }
      return ctx.on("branch")
        ? first
        : { alias: first.alias, repository: first.repository, description: first.description }
    }
    return round === 0
      ? sample
      : { ...sample, alias: `${sample.alias}-${round}`, repository: `${sample.repository}-${round}` }
  })

const settingsHandler = (ctx: Ctx) => async () => {
  const body = await recorded<SpaceSettingsInfo>(settingsKey)
  return {
    ...body,
    canUpdate: ctx.is("account", "admin"),
    settings: { ...body.settings, references: referencesOf(ctx) },
  }
}

export default story({
  title: "Repositories picker",
  section: "Chat",
  description:
    "The repositories chip after the space in the home composer's header (· GitHub name +N): the space's repositories from its settings (GET /space-settings/:id). It opens a palette that searches them, opens one on GitHub, and offers Add repository to whoever may change the space.",
  source: ["packages/app/src/features/session/repositories-picker.tsx"],
  dropped:
    "A space with no repositories, a settings request still loading or failed, and no space: the picker renders nothing (the header shows the space alone; see the Home page story). Picking a repository opens GitHub in a new tab.",
  at: "/",
  controls: {
    account: control.account(
      [
        { value: "admin", label: "Can change the space (Add repository row)" },
        { value: "member", label: "Cannot change the space" },
      ],
      "admin",
    ),
    disabled: control.boolean("Disabled (chat starting, or files already uploaded)", false),
    branch: control.boolean("First repository has a branch", true, { group: "Content" }),
    state: control.state(
      [
        { value: "closed", label: "Closed" },
        { value: "open", label: "Palette open" },
        { value: "search", label: "Search with a match (“doc”)" },
        { value: "noMatch", label: "Search matches nothing" },
        { value: "add", label: "Add repository dialog" },
      ],
      "closed",
    ),
    count: control.quantity("Repositories", 2, [1, 2, 5, 40]),
    name: control.text("First repository", "ren"),
  },
  presets: [
    { label: "Palette open", values: { state: "open" } },
    { label: "Many repositories, palette", values: { state: "open", count: 40 } },
    { label: "Long name", values: { name: text.unbreakable, count: 3 }, width: 360 },
    { label: "Long name, palette", values: { name: text.identifier, state: "open" } },
    { label: "Right-to-left name", values: { name: shape.rtl } },
  ],
  api: (ctx) => ({
    [settingsKey]: settingsHandler(ctx),
    "GET /repositories": repositoryListing,
  }),
  render: (ctx) => <RepositoriesPicker spaceId={engineering} disabled={ctx.on("disabled")} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed") || ctx.on("disabled")) return
    await play.click('[aria-label^="Repositories: "]')
    await play.find('input[aria-label="Search repositories"]')
    if (ctx.is("state", "search")) return play.type("doc", 'input[aria-label="Search repositories"]')
    if (ctx.is("state", "noMatch")) return play.type("no such repository", 'input[aria-label="Search repositories"]')
    if (ctx.is("state", "add") && ctx.is("account", "admin")) {
      await play.wait(200)
      await play.click('[data-row="add"]')
      await play.find("text=Cancel")
    }
  },
})

function Closable() {
  const [open, setOpen] = useState(true)
  return open ? <RepositoriesDialog spaceId={engineering} onClose={() => setOpen(false)} /> : null
}

export const Dialog = story({
  title: "Add repositories (from the composer)",
  section: "Chat",
  description:
    "The Add repositories dialog the composer's + menu (Repositories) and the picker's Add repository row open: it reads the space's repositories, lists the organization's GitHub repositories (GET /repositories), saves the picks into the space's settings and says so in a toast.",
  source: ["packages/app/src/features/session/repositories-picker.tsx"],
  dropped:
    "The dialog's own states (pasted URLs, GitHub not connected) belong to the Add repositories dialog story; here only what RepositoriesDialog adds: waiting for the space's settings, saving, the error and the toast. While the space's settings load the dialog renders nothing.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    data: control.data(
      [
        { value: "loaded", label: "GitHub repositories loaded" },
        { value: "loading", label: "Repositories loading" },
        { value: "failed", label: "Repositories failed to list" },
        { value: "offline", label: "Offline" },
      ],
      "loaded",
    ),
    state: control.state(
      [
        { value: "open", label: "Open" },
        { value: "picked", label: "Two repositories picked" },
        { value: "saving", label: "Saving" },
        { value: "failed", label: "Saving failed (error under the list)" },
        { value: "added", label: "Added (toast, dialog closes)" },
      ],
      "open",
      { when: { data: ["loaded"] } },
    ),
    count: control.quantity("Repositories already in the space", 1, [0, 1, 5]),
  },
  api: (ctx) => ({
    [settingsKey]: async () => {
      const body = await recorded<SpaceSettingsInfo>(settingsKey)
      return {
        ...body,
        settings: { ...body.settings, references: samples.slice(0, ctx.number("count")) },
      }
    },
    "GET /repositories": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail("UnavailableError", "GitHub did not answer. Try again in a minute.")
        : ctx.is("data", "offline")
          ? offline
          : repositoryListing,
    [`PATCH /space-settings/${engineering}`]: ctx.is("state", "saving")
      ? pending
      : ctx.is("state", "failed")
        ? () => fail("ForbiddenError", "Only space admins can change its repositories.")
        : async () => after(300, await recorded<SpaceSettingsInfo>(settingsKey)),
  }),
  render: () => <Closable />,
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded") || ctx.is("state", "open")) return
    await play.find("[role=dialog] [role=option]")
    await play.wait(200)
    const options = [...document.querySelectorAll<HTMLElement>("[role=dialog] [role=option]")].slice(0, 2)
    for (const option of options) await play.click(option)
    if (ctx.is("state", "picked")) return
    await play.click("text=Add 2 repositories")
    if (ctx.is("state", "added")) await holdToast(play)
  },
})
