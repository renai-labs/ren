import type { AppProfileInfo } from "@ren/client"
import { AccountAccess } from "../../../../src/components/account-actions.js"
import { AccountMenu, DeleteAccount } from "../../../../src/components/account-menu.js"
import { useRecorded } from "../../kit/data.js"
import { after, fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids } from "./mock.js"

const profiles = "GET /app-profiles?page=1&pageSize=100"
const chosen = {
  two: "apf_01M8BCWT6K55ZBJQWBW125EZJG",
  one: "apf_01M8BCWT9SFP6VPXQTG04CJQXS",
  every: "apf_01M8BCWDJFSD33Q1ZS0SVRCBVS",
} as const

const confirm = "[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type"

function profileOf(ctx: Ctx, list: ReadonlyArray<AppProfileInfo>): AppProfileInfo {
  const which = ctx.get("profile")
  const base =
    list.find((profile) => profile.id === chosen[which === "private" ? "one" : (which as keyof typeof chosen)]) ??
    list[0]!
  return {
    ...base,
    name: ctx.text("name"),
    ...(which === "private" ? { kind: "private" as const, spaces: [], allSpaces: false } : {}),
    ...(ctx.is("rights", "none")
      ? { canRemove: [], canAccess: false, canShareEverySpace: false }
      : ctx.is("rights", "no-every")
        ? { canShareEverySpace: false }
        : {}),
  }
}

function Parts(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const list = useRecorded<{ items: AppProfileInfo[] }>(profiles).items
  const profile = profileOf(ctx, list)
  const app = { mcps: null }
  if (ctx.is("part", "access")) return <AccountAccess profile={profile} />
  if (ctx.is("part", "delete"))
    return (
      <div className="w-80">
        <DeleteAccount profile={profile} app={app} onDeleted={() => undefined} />
      </div>
    )
  return (
    <AccountMenu
      profile={profile}
      app={app}
      from={
        ctx.is("from", "space")
          ? {
              spaceId: profile.spaces[0]?.id ?? ids.engineering,
              name: profile.spaces[0]?.name ?? "Engineering",
              members: 5,
            }
          : undefined
      }
    />
  )
}

export default story({
  title: "App account menus",
  section: "Apps",
  description:
    "The actions on one app account (a connected sign-in to an app, shared with some spaces): the row's ⋯ menu in an app's account list (AccountMenu: Remove from this space, Delete), the Delete account button at the bottom of the account dialog (DeleteAccount), and the Spaces menu in that dialog (AccountAccess) that adds or removes the account from spaces. Accounts come from GET /app-profiles, spaces from GET /spaces.",
  source: ["packages/app/src/components/account-menu.tsx", "packages/app/src/components/account-actions.tsx"],
  dropped:
    "Quantity: the Spaces menu lists the spaces you joined (6 here); the App sidebar story covers long space lists. The Undo in the 'removed' toast re-adds the space (a second request, not a new look).",
  controls: {
    part: control.select(
      "Part",
      [
        { value: "menu", label: "Row menu (AccountMenu)" },
        { value: "delete", label: "Delete account button (DeleteAccount)" },
        { value: "access", label: "Spaces menu (AccountAccess)" },
      ],
      "menu",
    ),
    profile: control.select(
      "Account",
      [
        { value: "two", label: "Shared with two spaces" },
        { value: "one", label: "Shared with one space: removing it is the last" },
        { value: "every", label: "Shared with every space" },
        { value: "private", label: "Personal account: no Spaces menu, no Remove" },
      ],
      "two",
    ),
    from: control.select(
      "Opened from",
      [
        { value: "space", label: "A space's Apps page" },
        { value: "settings", label: "Settings: no Remove from space" },
      ],
      "space",
      { when: { part: ["menu"] } },
    ),
    rights: control.account(
      [
        { value: "all", label: "May remove, change spaces and share with every space" },
        { value: "no-every", label: "May not share with every space" },
        { value: "none", label: "May not remove or change spaces" },
      ],
      "all",
      { label: "Rights on this account" },
    ),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Menu open" },
      { value: "remove", label: "Remove from space: confirm" },
      { value: "remove-failed", label: "Remove from space: failed (toast)" },
      { value: "removed", label: "Removed (toast with Undo)" },
      { value: "delete", label: "Delete: confirm" },
      { value: "deleting", label: "Delete: deleting" },
      { value: "delete-failed", label: "Delete: failed (toast stays)" },
      { value: "last-space", label: "Spaces menu: unticking the last space asks first" },
    ]),
    name: control.text("Account name", "Engineering · Sentry"),
  },
  presets: [
    {
      label: "Delete, one space",
      values: { part: "delete", profile: "one", state: "delete", name: "Engineering · Figma" },
    },
    { label: "Spaces menu open", values: { part: "access", state: "open" } },
    {
      label: "Last space",
      values: { part: "access", profile: "one", state: "last-space", name: "Engineering · Figma" },
    },
    { label: "Long name, delete", values: { part: "menu", state: "delete", name: text.sentences } },
    { label: "Right-to-left", values: { state: "remove", name: shape.rtl } },
  ],
  api: (ctx) => ({
    "POST /app-profiles/:id/access": ctx.is("state", "remove-failed")
      ? () => fail("ConflictError", "A chat in this space is using the account right now.")
      : async (request: MockRequest) => {
          const profile = profileOf(ctx, (await recorded<{ items: AppProfileInfo[] }>(profiles)).items)
          const removed = (request.body as { remove?: string[] } | undefined)?.remove ?? []
          return after(300, { ...profile, spaces: profile.spaces.filter((space) => !removed.includes(space.id)) })
        },
    "DELETE /app-profiles/:id": ctx.is("state", "delete-failed")
      ? () => fail(500, "The account could not be deleted.")
      : ctx.is("state", "deleting")
        ? pending
        : () => after(300, {}),
  }),
  render: (ctx) => <Parts ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "closed") return
    if (ctx.is("part", "delete")) {
      if (!state.startsWith("delete")) return
      await play.click("text=Delete account")
      if (state !== "delete") await play.click(confirm)
      return
    }
    if (ctx.is("part", "access")) {
      await play.click("[aria-haspopup=menu]")
      if (state === "last-space")
        await play.click('[role="menuitemcheckbox"][aria-checked="true"]:not([aria-disabled="true"])')
      return
    }
    await play.click("[aria-haspopup=menu]")
    if (state === "open") return
    if (state.startsWith("remove")) {
      await play.click("[role=menu] [role=menuitem]")
      if (state !== "remove") await play.click(confirm)
      return
    }
    if (state.startsWith("delet")) {
      await play.click("text=Delete")
      if (state !== "delete") await play.click(confirm)
    }
  },
})
