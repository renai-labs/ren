import { useState } from "react"
import {
  CreateOrganizationDialog,
  CreateOrganizationForm,
} from "../../../../src/components/create-organization-dialog.js"
import { after, json, offline, pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

function Dialog() {
  const [open, setOpen] = useState(true)
  return <CreateOrganizationDialog open={open} onOpenChange={setOpen} />
}

const taken = { code: "ORGANIZATION_SLUG_ALREADY_TAKEN", message: "Organization slug already taken" }

export default story({
  title: "Create organization dialog",
  section: "Dialogs and sheets",
  description:
    "The dialog the account menu's Create organization opens, and the same form (CreateOrganizationForm) on the /organizations/new page: a name, the slug made from it, a live availability check (Better Auth's check-slug) and the create call; on success it resets the session and opens the new organization's home.",
  source: ["packages/app/src/components/create-organization-dialog.tsx"],
  dropped:
    "Account: anyone signed in may create an organization. Quantity: one field. The /organizations/new page around the form (AuthLayout) is in the Auth and onboarding stories.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    part: control.select(
      "Part",
      [
        { value: "dialog", label: "CreateOrganizationDialog (account menu)" },
        { value: "form", label: "CreateOrganizationForm alone (as on /organizations/new)" },
      ],
      "dialog",
    ),
    state: control.state([
      { value: "empty", label: "Just opened (empty)" },
      { value: "checking", label: "Typed a name: checking the slug" },
      { value: "available", label: "Slug available" },
      { value: "taken", label: "Slug already in use (live check)" },
      { value: "unverified", label: "Slug check failed (no message, may submit)" },
      { value: "noName", label: "Submitted with no name (Enter a name.)" },
      { value: "creating", label: "Creating…" },
      { value: "failed", label: "Create failed (server message)" },
      { value: "takenOnCreate", label: "Create says the slug is taken" },
      { value: "offline", label: "Create while offline" },
      { value: "created", label: "Created (closes, opens the new home)" },
    ]),
    name: control.text("Name", "Northwind Robotics"),
  },
  presets: [
    { label: "Long name", values: { state: "available", name: text.sentences } },
    {
      label: "Unbreakable name",
      values: { state: "available", name: text.unbreakable },
      note: "The slug under the field is one long word; it wraps inside the dialog.",
    },
    {
      label: "Right-to-left name (empty slug)",
      values: { state: "creating", name: shape.rtl },
      note: "A name with no Latin letters or digits makes an empty slug: no slug line shows, and the form still sends the create call with an empty slug, leaving the server to refuse it.",
    },
    { label: "CJK name", values: { state: "available", name: shape.cjk } },
    { label: "Phone width", values: { state: "taken" }, width: 390 },
  ],
  api: (ctx) => ({
    "POST /auth/organization/check-slug": ctx.is("state", "checking")
      ? pending
      : ctx.is("state", "taken")
        ? json(taken, 400)
        : ctx.is("state", "unverified")
          ? json({ code: "INTERNAL_SERVER_ERROR", message: "Something went wrong." }, 500)
          : { status: true },
    "POST /auth/organization/create": ctx.is("state", "creating")
      ? pending
      : ctx.is("state", "failed")
        ? () =>
            after(
              400,
              json({ code: "FORBIDDEN", message: "You have reached the maximum number of organizations." }, 403),
            )
        : ctx.is("state", "takenOnCreate")
          ? () => after(400, json({ code: "ORGANIZATION_ALREADY_EXISTS", message: "Organization already exists" }, 400))
          : ctx.is("state", "offline")
            ? offline
            : () =>
                after(400, {
                  id: "org_01M8ZZZZZZZZZZZZZZZZZZZZZZ",
                  name: ctx.text("name"),
                  slug: "northwind-robotics",
                  createdAt: "2026-11-28T10:00:00.000Z",
                  members: [],
                }),
  }),
  render: (ctx) =>
    ctx.is("part", "form") ? (
      <div className="mx-auto flex w-full max-w-sm flex-col gap-6 p-10">
        <CreateOrganizationForm />
      </div>
    ) : (
      <Dialog />
    ),
  play: async (ctx, play) => {
    if (ctx.is("state", "empty")) return
    const input = await play.find("#organization-name")
    if (!ctx.is("state", "noName")) await play.type(ctx.text("name"), input)
    if (ctx.is("state", "checking", "available", "taken", "unverified")) return play.wait(600)
    await play.wait(500)
    await play.click("text=Create organization")
  },
})
