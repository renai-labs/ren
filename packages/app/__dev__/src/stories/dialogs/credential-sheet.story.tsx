import type { SpaceInfo } from "@ren/client"
import { useState } from "react"
import { CredentialSheet, ownerOptions, type Owner } from "../../../../src/components/credential-sheet.js"
import { useRecorded } from "../../kit/data.js"
import { after, fail, offline, pending, recorded } from "../../kit/mock/fetch.js"
import { many, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { holdToast, ids } from "./shared.js"

interface SpacePage {
  items: SpaceInfo[]
}

const openers = {
  organization: {
    title: "Add secret",
    description: "Paste a secret, such as an API key or token. Ren keeps it encrypted and never shows it again.",
  },
  space: { title: "Add secret to this space", description: "Every chat in this space can use it." },
} as const

function Sheet(props: { title: string; description: string; owners: Owner[] }) {
  const [open, setOpen] = useState(true)
  return (
    <CredentialSheet
      open={open}
      onOpenChange={setOpen}
      title={props.title}
      description={props.description}
      owners={props.owners}
      userId={ids.me}
    />
  )
}

function Story(props: {
  opener: keyof typeof openers
  spaces: number
  spaceName: string
  title: string
  description: string
}) {
  const recordedSpaces = useRecorded<SpacePage>("GET /spaces?page=1&pageSize=100").items.filter(
    (space) => space.membershipId !== null,
  )
  const spaces = many(recordedSpaces, props.spaces).map((space, index) =>
    index === 0 && props.spaceName ? { ...space, name: props.spaceName } : space,
  )
  const opener = openers[props.opener]
  const engineering = recordedSpaces.find((space) => space.id === ids.engineering)
  const owners =
    props.opener === "space"
      ? [{ value: `space:${ids.engineering}`, label: props.spaceName || (engineering?.name ?? "Engineering") }]
      : ownerOptions(spaces)
  return (
    <Sheet
      key={owners.length}
      title={props.title || opener.title}
      description={props.description || opener.description}
      owners={owners}
    />
  )
}

export default story({
  title: "Add secret sheet",
  section: "Dialogs and sheets",
  description:
    "The sheet that adds an API key or token (CredentialSheet), from Settings › Secrets (owner: organization, one of your spaces or only you) and from a space's Secrets tab (owner: that space). It posts to POST /credentials and checks the env name and hosts before sending.",
  source: ["packages/app/src/components/credential-sheet.tsx"],
  dropped:
    "Account: the sheet checks no role; the pages decide who sees Add secret. Data: the owner list comes from the caller's spaces, already loaded. A host the server rejects comes back as the same inline error line as any failed save.",
  overlay: true,
  width: 1280,
  height: 800,
  controls: {
    opener: control.select(
      "Opened from",
      [
        { value: "organization", label: "Settings › Secrets (owner picker)" },
        { value: "space", label: "A space's Secrets tab (one owner, no picker)" },
      ],
      "organization",
    ),
    state: control.state([
      { value: "empty", label: "Just opened (empty)" },
      { value: "filled", label: "Filled in" },
      { value: "owners", label: "Who can use it: menu open (Settings › Secrets only)" },
      { value: "anyHost", label: "Use on any website (no Websites field)" },
      { value: "badName", label: "Env name not UPPER_SNAKE_CASE (inline error)" },
      { value: "noHosts", label: "Websites only commas (inline error)" },
      { value: "saving", label: "Save secret: still saving" },
      { value: "failed", label: "Server refused (inline error)" },
      { value: "offline", label: "Save while offline (inline error)" },
      { value: "saved", label: "Saved (closes, toast)" },
    ]),
    spaces: control.quantity("Your spaces (owner options)", 6, [0, 1, 6, 40], {
      when: { opener: ["organization"] },
    }),
    name: control.text("Env name", "STRIPE_API_KEY"),
    secret: control.text("Secret", "sk_live_51NcKq2LkTq8hXbRzP4v"),
    hosts: control.text("Websites", "api.stripe.com, *.stripe.com"),
    spaceName: control.text("Space name (first owner option)", ""),
    title: control.text("Title", "", { help: "Empty: the opener's title." }),
    description: control.text("Description", "", { help: "Empty: the opener's description." }),
  },
  presets: [
    { label: "Space tab", values: { opener: "space", state: "filled" } },
    {
      label: "Long values",
      values: { state: "filled", name: text.identifier.toUpperCase(), secret: text.unbreakable, hosts: text.url },
    },
    { label: "Long space names in the menu", values: { state: "owners", spaceName: text.sentences, spaces: 40 } },
    { label: "Right-to-left copy", values: { title: shape.rtl, description: shape.mixed, spaceName: shape.rtl } },
    { label: "Long title and description", values: { title: text.sentences, description: text.paragraph } },
    { label: "Phone width", values: { state: "filled" }, width: 390 },
  ],
  api: (ctx) => ({
    "POST /credentials": ctx.is("state", "saving")
      ? pending
      : ctx.is("state", "failed")
        ? () =>
            after(
              300,
              fail("InvalidRequestError", "Use host names such as api.stripe.com or *.stripe.com; no IP address."),
            )
        : ctx.is("state", "offline")
          ? offline
          : async () => {
              const page = await recorded<{ items: unknown[] }>("GET /credentials?owner=space&page=1&pageSize=100")
              return after(400, page.items[0])
            },
  }),
  render: (ctx) => (
    <Story
      opener={ctx.get<keyof typeof openers>("opener")}
      spaces={ctx.number("spaces")}
      spaceName={ctx.text("spaceName")}
      title={ctx.text("title")}
      description={ctx.text("description")}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "empty")) return
    if (ctx.is("state", "owners")) {
      if (ctx.is("opener", "organization")) await play.click('[aria-label="Who can use it"]')
      return
    }
    await play.find("#credential-name")
    await play.type(ctx.is("state", "badName") ? "stripe-api-key" : ctx.text("name"), "#credential-name")
    await play.type(ctx.text("secret"), "#credential-key")
    if (ctx.is("state", "anyHost")) return play.click("#credential-any-host")
    await play.type(ctx.is("state", "noHosts") ? " , , " : ctx.text("hosts"), "#credential-hosts")
    if (ctx.is("state", "filled")) return
    await play.click("text=Save secret")
    if (ctx.is("state", "saved")) await holdToast(play)
  },
})
