import { ConfirmDialog } from "../../../../src/components/confirm-dialog.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Confirm dialog",
  section: "Dialogs and sheets",
  description:
    "The one confirmation every destructive or irreversible action goes through (delete, archive, remove, leave, disconnect). The caller passes the copy; the dialog owns the busy state while the action's promise runs.",
  source: ["packages/app/src/components/confirm-dialog.tsx"],
  dropped: "Quantity (one dialog). Data and Account (it has no data; callers decide who may open it).",
  overlay: true,
  width: 960,
  height: 560,
  controls: {
    tone: control.select("Tone", ["destructive", "default"], "destructive"),
    state: control.state([
      { value: "idle", label: "Waiting for an answer" },
      { value: "working", label: "Working: confirmed, action still running" },
      { value: "failed", label: "Action failed: stays open, buttons live again" },
    ]),
    title: control.text("Title", "Delete this space?"),
    description: control.text(
      "Description",
      "Its chats, tasks, files and automations are deleted for everyone. This can’t be undone.",
      {
        multiline: true,
      },
    ),
    action: control.text("Action label", "Delete space"),
    working: control.text("Working label", "Deleting…", { help: "Empty: the action label stays while it works." }),
    cancel: control.text("Cancel label", "", { help: "Empty: Cancel." }),
  },
  presets: [
    {
      label: "Archive (neutral)",
      values: {
        tone: "default",
        title: "Archive 12 tasks?",
        description: "These tasks will be removed from Tasks.",
        action: "Archive",
        working: "",
      },
    },
    {
      label: "Everything long",
      values: { title: text.sentences, description: text.paragraph, action: text.typical, cancel: text.typical },
    },
    { label: "Unbreakable", values: { title: text.unbreakable, description: text.url, action: text.unbreakable } },
    {
      label: "Right-to-left",
      values: { title: shape.rtl, description: shape.mixed, action: shape.rtl, cancel: "إلغاء" },
    },
  ],
  render: (ctx) => (
    <ConfirmDialog
      open
      onOpenChange={() => undefined}
      confirmation={{
        title: ctx.text("title"),
        description: ctx.text("description"),
        action: ctx.text("action"),
        tone: ctx.get<"destructive" | "default">("tone"),
        ...(ctx.text("working") ? { working: ctx.text("working") } : {}),
        ...(ctx.text("cancel") ? { cancel: ctx.text("cancel") } : {}),
      }}
      onConfirm={() =>
        ctx.is("state", "working")
          ? new Promise(() => undefined)
          : ctx.is("state", "failed")
            ? Promise.reject(new Error("The space still has running chats."))
            : undefined
      }
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "working", "failed"))
      await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
  },
})
