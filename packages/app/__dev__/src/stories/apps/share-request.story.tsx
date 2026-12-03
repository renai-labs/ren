import { Apps, type AppInfo, type AppProfileInfo, type AppProfilePage } from "@ren/client"
import { ShareRequest } from "../../../../src/features/apps/share-request.js"
import { useRecorded } from "../../kit/data.js"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, ids, keys } from "./shared.js"

const spaceNames = [
  { id: ids.engineering, name: "Engineering" },
  { id: ids.support, name: "Support" },
  { id: ids.factory, name: "Software Factory" },
  { id: ids.general, name: "General Space" },
] as const

const cases = {
  addShared: { account: "engineering-figma", space: "growth" },
  addPrivate: { account: "figma-mine", space: "growth" },
  addPersonal: { account: "engineering-figma", space: "qa-main-1126-s-personal-space" },
  done: { account: "engineering-figma", space: "engineering" },
  donePersonal: { account: "figma-mine", space: "qa-main-1126-s-personal-space" },
  lockedAdmin: { account: "figma-locked", space: "growth" },
  lockedOwner: { account: "figma-priya", space: "growth" },
  lockedUnknown: { account: "figma-former", space: "growth" },
  gone: { account: "deleted-account", space: "growth" },
  goneSpace: { account: "engineering-figma", space: "a-deleted-space" },
} as const

type Case = keyof typeof cases

function caseOf(ctx: Ctx): Case {
  const chosen = ctx.get<Case>("case")
  if (ctx.is("state", "copied", "copyFailed") && !chosen.startsWith("locked")) return "lockedOwner"
  if (ctx.is("state", "adding", "added", "addFailed") && !chosen.startsWith("add")) return "addShared"
  return chosen
}

function accounts(template: AppProfileInfo, ctx: Ctx): AppProfileInfo[] {
  const before = ctx.number("spaces")
  const shared = {
    ...template,
    spaces: spaceNames.slice(0, Math.max(1, Math.min(before, spaceNames.length))),
    hiddenSpaces: Math.max(0, before - spaceNames.length),
  }
  const personal = (slug: string, userId: string, id: string): AppProfileInfo => ({
    ...template,
    id,
    slug,
    kind: "private",
    userId,
    allSpaces: false,
    spaces: [],
    hiddenSpaces: 0,
  })
  const name = ctx.text("account")
  return [
    shared,
    personal("figma-mine", ids.me, "apf_01M8DCVSTPRF00000000000001"),
    { ...shared, id: "apf_01M8DCVSTPRF00000000000002", slug: "figma-locked", canAccess: false, canAdd: [] },
    personal("figma-priya", ids.priya, "apf_01M8DCVSTPRF00000000000003"),
    personal("figma-former", "usr_01M8ZZZZZZZZZZZZZZZZZZZZZZ", "apf_01M8DCVSTPRF00000000000004"),
  ].map((profile) => (name ? { ...profile, name } : profile))
}

function Request(props: { ctx: Ctx }) {
  const recordedApp = useRecorded<AppInfo>(`GET /apps/${ids.figma}`)
  const app = Apps.fromApp(recordedApp)
  const chosen = cases[caseOf(props.ctx)]
  return (
    <ShareRequest
      app={{ ...app, ...(props.ctx.text("app") ? { name: props.ctx.text("app") } : {}) }}
      account={chosen.account}
      space={chosen.space}
      onChat={() => undefined}
      onClose={() => undefined}
    />
  )
}

export default story({
  title: "Share request",
  section: "Apps",
  description:
    "The dialog a share link opens on an app's page (/apps/:app?account=…&space=…): add an account to a space you may add it to, ask its owner or an admin when you may not (copies a request), or say it is already there or the link is dead. Accounts come from GET /app-profiles, spaces from GET /spaces.",
  source: ["packages/app/src/features/apps/share-request.tsx"],
  dropped:
    "Quantity of accounts: the dialog shows one. Account role: the rule is the account's canAdd and kind, set by the server, so the cases below cover it.",
  overlay: true,
  width: 960,
  height: 720,
  controls: {
    case: control.select(
      "Link",
      [
        { value: "addShared", label: "Add a shared account to Growth" },
        { value: "addPrivate", label: "Add your private account to Growth (it stops being yours)" },
        { value: "addPersonal", label: "Add a shared account to your personal space" },
        { value: "done", label: "Already in the space" },
        { value: "donePersonal", label: "Your private account, your personal space" },
        { value: "lockedAdmin", label: "Locked: only an admin can add it" },
        { value: "lockedOwner", label: "Locked: Priya's private account" },
        { value: "lockedUnknown", label: "Locked: a private account of someone who left" },
        { value: "gone", label: "The account no longer exists" },
        { value: "goneSpace", label: "The space no longer exists" },
      ],
      "addShared",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Accounts still loading (renders nothing)" },
      {
        value: "failed",
        label: "Accounts failed to load",
        note: "Reads as a dead link: “This link no longer works”.",
      },
    ]),
    state: control.state([
      { value: "idle", label: "Waiting for an answer" },
      { value: "adding", label: "Add: still adding (can't close)" },
      { value: "added", label: "Add: done (toast)" },
      { value: "addFailed", label: "Add: failed (toast)" },
      { value: "copied", label: "Locked: request copied (toast)" },
      { value: "copyFailed", label: "Locked: the clipboard refused (toast)" },
    ]),
    clipboard: control.feature(
      "Clipboard",
      [
        { value: "yes", label: "The host can copy" },
        { value: "no", label: "The host cannot copy (no button)" },
      ],
      "yes",
    ),
    spaces: control.quantity("Spaces the account is already in", 1, [1, 2, 4, 9]),
    account: control.text("Account name", "Engineering · Figma"),
    app: control.text("App name", "", { help: "Empty: Figma." }),
  },
  presets: [
    { label: "Locked, from Priya", values: { case: "lockedOwner" } },
    { label: "In many spaces", values: { spaces: 9 } },
    { label: "Long account name", values: { account: text.sentences } },
    {
      label: "Unbreakable account name",
      values: { account: text.unbreakable, case: "lockedOwner" },
    },
    { label: "Right-to-left", values: { account: shape.rtl, app: shape.rtl } },
    { label: "Phone width", values: {}, width: 390 },
  ],
  platform: (ctx) =>
    ctx.is("clipboard", "no")
      ? { writeClipboardText: undefined }
      : ctx.is("state", "copyFailed")
        ? { writeClipboardText: () => Promise.reject(new Error("The browser blocked the clipboard.")) }
        : {},
  api: (ctx) => ({
    "GET /app-profiles": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail(500, "Accounts are unavailable right now.")
        : async () => {
            const body = await recorded<AppProfilePage>(keys.profiles)
            const template = body.items.find((profile) => profile.appId === ids.figma)!
            const items = [...body.items.filter((profile) => profile.appId !== ids.figma), ...accounts(template, ctx)]
            return { ...body, items, total: items.length }
          },
    "POST /app-profiles/:id/access": ctx.is("state", "adding")
      ? pending
      : ctx.is("state", "addFailed")
        ? () => fail("ForbiddenError", "Only an admin can add this account to Growth.")
        : async () => (await recorded<AppProfilePage>(keys.profiles)).items[0],
    "POST /app-profiles/:id/promote": ctx.is("state", "adding")
      ? pending
      : ctx.is("state", "addFailed")
        ? () => fail("ForbiddenError", "Only an admin can add this account to Growth.")
        : async () => (await recorded<AppProfilePage>(keys.profiles)).items[0],
  }),
  render: (ctx) => <Request ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || !ctx.is("data", "loaded")) return
    const button = await play.find('[data-dialog=share-request] [data-part=action] button', 8000)
    await play.click(button)
    if (state === "adding") return
    await holdToast(play)
  },
})
