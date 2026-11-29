import { useState } from "react"
import { Field, FieldLabel } from "@ren/ui/field"
import { Row, Rows } from "../../../../src/components/page.js"
import {
  backgroundActivities,
  Choice,
  deliveries,
  PasswordDialog,
  roleOptions,
  roles,
  stepPlaces,
  ThemePicker,
  timelineWidths,
} from "../../../../src/components/settings-shared.js"
import { after, offline } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const optionSets = {
  roles,
  plainRoles: roleOptions,
  steps: stepPlaces,
  deliveries,
  activity: backgroundActivities,
  widths: timelineWidths,
} as const

const looks = {
  row: undefined,
  field: "w-full",
  badge:
    "-ml-2 gap-1 border-transparent bg-transparent px-2 text-muted-foreground hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground dark:bg-transparent dark:hover:bg-muted",
} as const

function Chooser(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const key = ctx.get<keyof typeof optionSets>("options")
  const base: ReadonlyArray<{ value: string; label: string }> = optionSets[key]
  const custom = ctx.text("label")
  const options = custom ? base.map((option, index) => (index === 0 ? { ...option, label: custom } : option)) : base
  const [value, setValue] = useState(options[0]?.value ?? "")
  const look = ctx.get<keyof typeof looks>("look")
  const choice = (
    <Choice
      label="Role"
      options={options}
      value={value}
      disabled={ctx.on("disabled")}
      size={look === "badge" ? "sm" : undefined}
      className={looks[look]}
      onChange={setValue}
    />
  )
  if (look === "field")
    return (
      <Field>
        <FieldLabel>Role</FieldLabel>
        {choice}
      </Field>
    )
  if (look === "badge") return <span className="flex items-center gap-3 text-sm">Priya Raman {choice}</span>
  return (
    <Rows>
      {[
        <Row key="choice" title="Default role for new members">
          {choice}
        </Row>,
      ]}
    </Rows>
  )
}

export default story({
  title: "Choice (settings select)",
  section: "Forms",
  description:
    "The select every settings page uses for one choice out of a few (Choice): preference rows, a member's role in the members table, the invite role, channel and compute settings. Options and value come from the caller; each option may carry an icon.",
  source: ["packages/app/src/components/settings-shared.tsx"],
  dropped: "Data and Account: the caller passes options and decides when it is disabled.",
  width: 640,
  height: 360,
  controls: {
    look: control.select(
      "Placement",
      [
        { value: "row", label: "End of a settings row (borderless)" },
        { value: "field", label: "Full-width form field (invite role)" },
        { value: "badge", label: "Small, in a table (member role)" },
      ],
      "row",
    ),
    options: control.select(
      "Options",
      [
        { value: "roles", label: "Roles with icons" },
        { value: "plainRoles", label: "Roles, no icons" },
        { value: "steps", label: "Ren’s steps (long labels)" },
        { value: "deliveries", label: "Follow-up delivery" },
        { value: "activity", label: "Background activity (4)" },
        { value: "widths", label: "Timeline width (2)" },
      ],
      "roles",
    ),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Open" },
    ]),
    disabled: control.boolean("Disabled", false),
    label: control.text("First option's label", "", { help: "Empty: the option's own label." }),
  },
  presets: [
    { label: "Member role in a table, open", values: { look: "badge", state: "open" } },
    { label: "Long option, narrow row", values: { options: "steps" }, width: 360 },
    { label: "Long custom label", values: { label: text.sentences, state: "open" } },
    { label: "Unbreakable label", values: { label: text.unbreakable } },
    { label: "Right-to-left label", values: { label: shape.rtl, state: "open" } },
  ],
  render: (ctx) => <Chooser ctx={ctx} />,
  play: async (ctx, play) => {
    if (!ctx.is("state", "open") || ctx.on("disabled")) return
    await play.click("[data-slot=select-trigger]")
    await play.find("[role=listbox]")
  },
})

const fill = async (play: Play, values: { current: string; next: string; confirm: string }) => {
  await play.type(values.current, 'input[name="Current password"]')
  await play.type(values.next, 'input[name="New password"]')
  await play.type(values.confirm, 'input[name="Confirm new password"]')
  const submit = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button[type=submit]")].at(0)
  if (!submit) throw new Error("play: no submit button in the password dialog")
  await play.click(submit)
}

export const Password = story({
  title: "Change password dialog",
  section: "Dialogs and sheets",
  description:
    "The Change button on the Preferences page and its dialog (PasswordDialog): current password, new password twice and whether to sign out other devices. It checks length and match in the browser, then calls Better Auth's change-password; success closes it with a toast.",
  source: ["packages/app/src/components/settings-shared.tsx"],
  dropped:
    "Account: only shown to members who sign in with a password (the page decides). Quantity and content: fixed copy; the error text from the server is shown as is.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    state: control.state([
      { value: "closed", label: "Closed (the Change button)" },
      { value: "open", label: "Open, empty" },
      { value: "short", label: "New password too short" },
      { value: "mismatch", label: "New passwords don’t match" },
      { value: "saving", label: "Saving (spinner, button disabled)" },
      { value: "wrong", label: "Current password wrong (server error)" },
      { value: "offline", label: "Offline (error under the fields)" },
      { value: "done", label: "Changed (dialog closes, toast)" },
    ]),
    serverError: control.text("Server error", "Invalid password", { when: { state: ["wrong"] } }),
  },
  presets: [{ label: "Long server error", values: { state: "wrong", serverError: text.sentences } }],
  api: (ctx) => ({
    "POST /auth/change-password": ctx.is("state", "saving")
      ? () => new Promise(() => undefined)
      : ctx.is("state", "wrong")
        ? () =>
            new Response(JSON.stringify({ code: "INVALID_PASSWORD", message: ctx.text("serverError") }), {
              status: 400,
              headers: { "content-type": "application/json" },
            })
        : ctx.is("state", "offline")
          ? offline
          : () => after(400, { token: null }),
  }),
  render: () => (
    <div className="mx-auto w-160 pt-8">
      <Rows>
        {[
          <Row key="password" title="Password">
            <PasswordDialog />
          </Row>,
        ]}
      </Rows>
    </div>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("text=Change")
    await play.find('input[name="Current password"]')
    if (ctx.is("state", "open")) return
    const good = "correct horse battery"
    if (ctx.is("state", "short")) return fill(play, { current: good, next: "short", confirm: "short" })
    if (ctx.is("state", "mismatch"))
      return fill(play, { current: good, next: "staple-battery-42", confirm: "staple-battery-43" })
    await fill(play, { current: good, next: "staple-battery-42", confirm: "staple-battery-42" })
    if (ctx.is("state", "done")) await play.hover(await play.find("[data-sonner-toast]", 4000))
  },
})

export const Theme = story({
  title: "Theme picker",
  section: "Settings",
  description:
    "The three preview cards at the top of Appearance on the Preferences page (ThemePicker): System, Light and Dark, a radio group that switches the app's theme at once. The choice is a browser preference.",
  source: ["packages/app/src/components/settings-shared.tsx"],
  dropped:
    "Data, Account, Content and Quantity: a fixed set of three, stored in the browser. Choosing Light or Dark here also switches the canvas, as it does the app.",
  width: 640,
  controls: {
    selected: control.select(
      "Chosen",
      [
        { value: "current", label: "The canvas theme (Light or Dark)" },
        { value: "system", label: "System (follows the computer)" },
      ],
      "current",
    ),
  },
  storage: (ctx) => (ctx.is("selected", "system") ? { "theme.v1": "system" } : {}),
  render: () => (
    <Rows>
      {[<ThemePicker key="theme" />]}
    </Rows>
  ),
})
