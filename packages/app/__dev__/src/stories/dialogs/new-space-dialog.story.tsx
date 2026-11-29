import { useState } from "react"
import { NewSpaceDialog } from "../../../../src/components/new-space-dialog.js"
import { after, fail, offline, pending, recorded } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { holdToast, ids } from "./shared.js"

function Dialog() {
  const [open, setOpen] = useState(true)
  return <NewSpaceDialog open={open} onOpenChange={setOpen} />
}

export default story({
  title: "New space dialog",
  section: "Dialogs and sheets",
  description:
    "The dialog that creates a space, opened from the sidebar's Spaces group and the Spaces page: a name and an optional description, sent with POST /spaces; on success it closes, toasts and opens the new space.",
  source: ["packages/app/src/components/new-space-dialog.tsx"],
  dropped:
    "Account: the dialog checks no role (callers decide who sees the button). Quantity: one form. An empty name is stopped by the browser's own required-field bubble, which a screenshot cannot show.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    state: control.state([
      { value: "empty", label: "Just opened (empty)" },
      { value: "filled", label: "Filled in" },
      { value: "saving", label: "Create space: still saving" },
      { value: "failed", label: "Create failed (error toast, stays open)" },
      { value: "offline", label: "Create while offline (error toast)" },
      { value: "created", label: "Created (closes, toast, opens the space)" },
    ]),
    name: control.text("Name", "Platform reliability"),
    description: control.text(
      "Description",
      "On-call runbooks, incident follow-ups and the agents that triage alerts.",
      { multiline: true },
    ),
  },
  presets: [
    {
      label: "Long name and description",
      values: { state: "filled", name: text.sentences, description: text.paragraph },
      note: "The description grows with its text; the dialog scrolls inside the viewport.",
    },
    { label: "Unbreakable", values: { state: "filled", name: text.unbreakable, description: text.url } },
    { label: "Right-to-left", values: { state: "filled", name: shape.rtl, description: shape.mixed } },
    { label: "Phone width", values: { state: "filled" }, width: 390 },
  ],
  api: (ctx) => ({
    "POST /spaces": ctx.is("state", "saving")
      ? pending
      : ctx.is("state", "failed")
        ? () => fail("ConflictError", "A space with this name already exists.")
        : ctx.is("state", "offline")
          ? offline
          : async () => {
              const space = await recorded<{ name: string }>(`GET /spaces/${ids.engineering}`)
              return after(600, { ...space, name: ctx.text("name") })
            },
  }),
  render: () => <Dialog />,
  play: async (ctx, play) => {
    if (ctx.is("state", "empty")) return
    await play.find("#space-name")
    await play.type(ctx.text("name"), "#space-name")
    await play.type(ctx.text("description"), "#space-description")
    if (ctx.is("state", "filled")) return
    await play.click("text=Create space")
    if (ctx.is("state", "saving")) return
    await holdToast(play)
  },
})
