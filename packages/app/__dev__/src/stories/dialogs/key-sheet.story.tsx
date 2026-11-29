import type { CredentialInfo } from "@ren/client"
import { useState } from "react"
import { KeySheet } from "../../../../src/components/key-sheet.js"
import { useRecorded } from "../../kit/data.js"
import { after, fail, offline, pending, recorded } from "../../kit/mock/fetch.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, ids } from "./shared.js"

const list = "GET /credentials?owner=space&page=1&pageSize=100"

interface CredentialPage {
  items: CredentialInfo[]
}

const types = {
  key: "crd_01M8BCTA1ZYYXZ9C0VT4X2AYK8",
  basic: "crd_01M8BCTA506PM6F4SYE4G2CZVZ",
  fields: "crd_01M8BCTA30SKA6QKR0K0WME0K1",
  oauth: "crd_01M8BCTA1ZYYXZ9C0VT4X2AYK8",
  route: "crd_01M8BCTA1ZYYXZ9C0VT4X2AYK8",
  client_credentials: "crd_01M8BCTA1ZYYXZ9C0VT4X2AYK8",
} as const

const owners: Record<string, CredentialInfo["owner"]> = {
  space: { kind: "space", spaceId: ids.engineering },
  org: { kind: "org" },
  me: { kind: "person", userId: ids.me },
  someone: { kind: "person", userId: "usr_01M8BC6D9B9ADDCGV5BT4SNFPN" },
  hidden: { kind: "space", spaceId: "spc_01M8ZZZZZZZZZZZZZZZZZZZZZZ" },
}

const hostSets = {
  listed: undefined,
  any: ["*"],
  many: [
    "api.stripe.com",
    "*.stripe.com",
    "files.stripe.com",
    "connect.stripe.com",
    "hooks.stripe.com",
    "uploads.stripe.com",
    "dashboard.stripe.com",
    "checkout.stripe.com",
  ],
} as const

function shapeKey(base: CredentialInfo, ctx: Ctx): CredentialInfo {
  const type = ctx.get<CredentialInfo["type"]>("type")
  const hosts = hostSets[ctx.get<keyof typeof hostSets>("hosts")]
  return {
    ...base,
    type,
    label: ctx.text("label"),
    name: ctx.text("name") || null,
    keyPreview: type === "key" ? (base.keyPreview ?? "4f2a") : null,
    account: type === "oauth" ? ({ id: "acc_1", name: ctx.text("account") } as CredentialInfo["account"]) : null,
    delivery: ctx.on("delivered") ? "delivered" : "egress",
    owner: owners[ctx.get("owner")] ?? base.owner,
    hosts: hosts ? [...hosts] : base.hosts,
  }
}

function Sheet(props: { ctx: Ctx }) {
  const page = useRecorded<CredentialPage>(list)
  const base = page.items.find((item) => item.id === types[props.ctx.get<keyof typeof types>("type")]) ?? page.items[0]!
  const [open, setOpen] = useState(true)
  return <KeySheet credential={open ? shapeKey(base, props.ctx) : undefined} onClose={() => setOpen(false)} />
}

export default story({
  title: "Secret sheet",
  section: "Dialogs and sheets",
  description:
    "The sheet a secret's row opens in a secrets table (Settings › Secrets, a space's Secrets tab): its type, preview, account and creation date, then a display name, a new secret, the owner and the websites; Save sends only what changed (PATCH, then move, then rotate) and Delete asks first.",
  source: ["packages/app/src/components/key-sheet.tsx"],
  dropped:
    "Account: the sheet checks no role; the table decides who can open a row. Data: the credential comes from the table's list; the owner options come from the spaces list, already loaded. Route and client-credentials secrets share the plain branch (no preview, no rotate).",
  overlay: true,
  width: 1280,
  height: 800,
  controls: {
    type: control.select(
      "Type",
      [
        { value: "key", label: "API key (preview, may rotate)" },
        { value: "basic", label: "Username and password" },
        { value: "fields", label: "Fields" },
        { value: "oauth", label: "Sign-in (account, no rotate)" },
        { value: "route", label: "Route" },
        { value: "client_credentials", label: "Client credentials" },
      ],
      "key",
    ),
    owner: control.select(
      "Owner",
      [
        { value: "space", label: "A space (Engineering)" },
        { value: "org", label: "Organization" },
        { value: "me", label: "Only me" },
        { value: "someone", label: "Someone else (no owner picker)" },
        {
          value: "hidden",
          label: "A space not in your list (no owner picker)",
        },
      ],
      "space",
    ),
    hosts: control.select(
      "Websites",
      [
        { value: "listed", label: "Two hosts" },
        { value: "any", label: "Any website (switch on)" },
        { value: "many", label: "Eight hosts" },
      ],
      "listed",
    ),
    delivered: control.boolean("Delivered into the chat's environment", false),
    state: control.state([
      { value: "open", label: "Open" },
      { value: "edited", label: "Edited (name, new secret)" },
      { value: "owners", label: "Who can use it: menu open" },
      { value: "noHosts", label: "Websites emptied (inline error)" },
      { value: "saving", label: "Save: still saving" },
      { value: "failed", label: "Save failed (inline error)" },
      { value: "offline", label: "Save while offline (inline error)" },
      { value: "saved", label: "Saved (closes, toast)" },
      { value: "delete", label: "Delete: confirmation" },
      { value: "deleting", label: "Delete: still deleting" },
      { value: "deleteFailed", label: "Delete failed (toast, confirmation stays)" },
      { value: "deleted", label: "Deleted (closes, toast)" },
    ]),
    label: control.text("Env name", "SENTRY_AUTH_TOKEN"),
    name: control.text("Display name", "Sentry (test)"),
    account: control.text("Account name (Sign-in)", "priya@example.com"),
  },
  presets: [
    { label: "Sign-in secret", values: { type: "oauth", owner: "me" } },
    { label: "Fields, someone else's", values: { type: "fields", owner: "someone" } },
    {
      label: "Long names",
      values: { label: text.identifier.toUpperCase(), name: text.sentences, account: people[5].email },
      note: "The env name in the title truncates; the display name and account truncate in their rows.",
    },
    { label: "Unbreakable", values: { label: text.unbreakable.toUpperCase(), name: text.unbreakable, hosts: "many" } },
    { label: "Right-to-left", values: { name: shape.rtl, account: shape.mixed } },
    { label: "Phone width", values: { state: "edited" }, width: 390 },
  ],
  api: (ctx) => {
    const saved = async () => {
      const page = await recorded<CredentialPage>(list)
      return after(300, page.items[0])
    }
    const write = ctx.is("state", "saving")
      ? pending
      : ctx.is("state", "failed")
        ? () => after(300, fail("ConflictError", "Another secret in this space already uses that display name."))
        : ctx.is("state", "offline")
          ? offline
          : saved
    return {
      "PATCH /credentials/:id": write,
      "POST /credentials/:id/move": write,
      "POST /credentials/:id/rotate": write,
      "POST /credentials/:id/remove": ctx.is("state", "deleting")
        ? pending
        : ctx.is("state", "deleteFailed")
          ? () => after(300, fail("ForbiddenError", "Only the owner of this secret can delete it."))
          : saved,
    }
  },
  render: (ctx) => <Sheet ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) return
    await play.find("#key-name")
    if (ctx.is("state", "owners")) return play.click('[aria-label="Who can use it"]')
    if (ctx.is("state", "delete", "deleting", "deleteFailed", "deleted")) {
      await play.click("text=Delete")
      if (ctx.is("state", "delete")) return
      await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
      if (ctx.is("state", "deleteFailed", "deleted")) await holdToast(play)
      return
    }
    await play.type("Sentry, production", "#key-name")
    if (document.querySelector("#key-value")) await play.type("sntrys_eyJpYXQiOjE3MzI3ODc0MDB9", "#key-value")
    if (ctx.is("state", "noHosts")) {
      if (document.querySelector("#key-any-host[data-checked]")) await play.click("#key-any-host")
      await play.type(" , ", await play.find("#key-hosts"))
    }
    if (ctx.is("state", "edited")) return
    await play.click("text=Save")
    if (ctx.is("state", "saved")) await holdToast(play)
  },
})
