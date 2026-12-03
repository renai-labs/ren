import type { AppProfileInfo } from "@ren/client"
import { IconTrash } from "@tabler/icons-react"
import { AppsTable, type AppsTableRow } from "../../../../src/components/apps-table.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { customId, detailHandlers, ids, special, useAccounts, useCatalogApp } from "./shared.js"

type Kind =
  | "connected"
  | "missing"
  | "expired"
  | "someExpired"
  | "credits"
  | "needsOne"
  | "needsMany"
  | "bundleReady"
  | "bundleOne"
  | "bundleMany"
  | "viaOne"
  | "viaMany"

const kinds: ReadonlyArray<{ value: Kind; label: string }> = [
  { value: "connected", label: "Connected" },
  { value: "missing", label: "Not connected" },
  { value: "expired", label: "Needs sign-in" },
  { value: "someExpired", label: "2 of 3 need sign-in" },
  { value: "credits", label: "Connected · Managed by Ren" },
  { value: "needsOne", label: "Connected, needs one app" },
  { value: "needsMany", label: "Connected, needs 3 apps" },
  { value: "bundleReady", label: "Bundle, ready" },
  { value: "bundleOne", label: "Bundle, 1 needs sign-in" },
  { value: "bundleMany", label: "Bundle, 2 need sign-in" },
  { value: "viaOne", label: "Added by one bundle" },
  { value: "viaMany", label: "Added by 2 bundles" },
]

const usedIn = ["Engineering", "Every space", "Engineering, Software Factory", "Personal", "Not in any space"] as const

function Table(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const github = useCatalogApp(ids.github)
  const figma = useCatalogApp(ids.figma)
  const linear = useCatalogApp(ids.linear)
  const sentry = useCatalogApp(ids.sentry)
  const exa = useCatalogApp(ids.exa)
  const custom = useCatalogApp(customId(0))
  const bundle = useCatalogApp(special.bundle)
  const connected = useAccounts(github, { count: 1, status: "connected" })
  const missing = useAccounts(figma, { count: 1, status: "missing" })
  const expired = useAccounts(sentry, { count: 3, status: "expired" })
  const mixed: AppProfileInfo[] = [expired[0]!, ...useAccounts(sentry, { count: 3, status: "connected" }).slice(1)].map(
    (profile, index) => (index === 1 ? { ...profile, items: expired[1]!.items } : profile),
  )
  const credits = useAccounts(exa, { count: 1, status: "missing" })
  const customAccounts = useAccounts(custom, { count: 1, status: "connected" })
  const rowOf = (kind: Kind, index: number): AppsTableRow => {
    const used = usedIn[index % usedIn.length]!
    if (kind === "connected") return { app: github, profiles: connected, usedIn: used }
    if (kind === "missing") return { app: figma, profiles: missing, usedIn: used }
    if (kind === "expired") return { app: sentry, profiles: expired.slice(0, 1), usedIn: used }
    if (kind === "someExpired") return { app: sentry, profiles: mixed, usedIn: used }
    if (kind === "credits") return { app: exa, profiles: credits, usedIn: used }
    if (kind === "needsOne") return { app: custom, profiles: customAccounts, usedIn: used, needs: [linear] }
    if (kind === "needsMany") return { app: custom, profiles: customAccounts, usedIn: used, needs: [linear, sentry, figma] }
    if (kind === "bundleReady") return { app: bundle, profiles: [], usedIn: used, bundle: { total: 3, signIn: [] } }
    if (kind === "bundleOne") return { app: bundle, profiles: [], usedIn: used, bundle: { total: 3, signIn: [linear] } }
    if (kind === "bundleMany")
      return { app: bundle, profiles: [], usedIn: used, bundle: { total: 3, signIn: [linear, sentry] } }
    if (kind === "viaOne") return { app: linear, profiles: missing, usedIn: used, partOf: ["Engineering toolkit"] }
    return { app: linear, profiles: missing, usedIn: used, partOf: ["Engineering toolkit", "Product toolkit"] }
  }
  const first = ctx.get<Kind>("first")
  const order = [first, ...kinds.map((kind) => kind.value).filter((kind) => kind !== first)]
  const rows = Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const row = rowOf(order[index % order.length]!, index)
    const app = { ...row.app, id: index < order.length ? `${row.app.id}-${order[index % order.length]}` : `${row.app.id}-${index}` }
    if (index !== 0) return { ...row, app }
    return {
      ...row,
      app: { ...app, ...(ctx.text("name") ? { name: ctx.text("name") } : {}) },
      ...(ctx.text("usedIn") ? { usedIn: ctx.text("usedIn") } : {}),
    }
  })
  return (
    <AppsTable
      rows={rows}
      empty={ctx.text("empty")}
      onOpen={() => undefined}
      onNew={() => undefined}
      {...(ctx.on("add") ? { onAdd: () => undefined } : {})}
      {...(ctx.on("remove")
        ? {
            remove: (row: AppsTableRow) => ({
              label: "Remove from Engineering",
              icon: IconTrash,
              onSelect: () => undefined,
              confirm: {
                title: `Remove ${row.app.name} from Engineering?`,
                description: `Chats in Engineering lose ${row.app.name}’s tools and skills.`,
                action: "Remove",
              },
            }),
          }
        : {})}
    />
  )
}

export default story({
  title: "Apps table",
  section: "Apps",
  description:
    "The apps added to a space, as a table on the space's Apps tab: icon, name and account count, where each is used, a status badge (connected, needs sign-in, needs another app, a bundle's progress) and a row menu (Open, New account, Add or Connect what it needs, Remove). rowBadge and rowMenuItems also feed the dark theme's row list there.",
  source: ["packages/app/src/components/apps-table.tsx"],
  dropped:
    "Data and Account: the space's Apps tab passes the rows and decides who may remove (its own story). Loading is the tab's TableSample.",
  width: 960,
  controls: {
    first: control.select("First row", kinds, "connected"),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "menu", label: "First row's menu open" },
      { value: "remove", label: "Remove: confirmation" },
    ]),
    add: control.boolean("Menu offers Add / Connect (onAdd)", true),
    remove: control.boolean("Menu offers Remove", true),
    count: control.quantity("Rows", 12, [0, 1, 12, 60]),
    name: control.text("First app's name", ""),
    usedIn: control.text("First row's “Used in”", ""),
    empty: control.text("Empty text", "No apps in Engineering yet"),
  },
  presets: [
    { label: "Menu of a row that needs apps", values: { first: "needsMany", state: "menu" } },
    { label: "Menu of a bundle", values: { first: "bundleMany", state: "menu" } },
    { label: "Empty", values: { count: 0 } },
    { label: "Long name and spaces", values: { name: text.sentences, usedIn: text.paragraph } },
    { label: "Unbreakable", values: { name: text.unbreakable, usedIn: text.identifier }, width: 640 },
    { label: "Right-to-left", values: { name: shape.rtl, usedIn: shape.mixed } },
    { label: "Narrow", values: {}, width: 560 },
  ],
  api: () => ({ ...detailHandlers() }),
  render: (ctx) => <Table ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "idle") || ctx.number("count") === 0) return
    await play.click(await play.find('tbody button[aria-label$=" actions"]', 6000))
    if (ctx.is("state", "menu")) return
    if (!ctx.on("remove")) throw new Error("play: turn on Remove to open its confirmation")
    await play.click(await play.find("text=Remove from Engineering"))
  },
})
