import { PastedChip } from "../../../../src/features/session/pasted-chip.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { holdToast } from "../tasks/task-shape.js"
import { pastedLog } from "./composer-shape.js"

export default story({
  title: "Pasted text chip",
  section: "Chat",
  description:
    "A long paste turned into a chip: in the composer above the message (click puts the text back in the message, × removes it), and in a sent message, where a click opens the whole text in a dialog with Copy. The text is the user's own paste.",
  source: ["packages/app/src/features/session/pasted-chip.tsx"],
  dropped: "Data and Account (the paste is local text). The dialog has no editing: a sent paste is read-only.",
  controls: {
    where: control.select(
      "Where",
      [
        { value: "composer", label: "In the composer (editable, removable)" },
        { value: "message", label: "In a sent message (opens a dialog)" },
      ],
      "composer",
    ),
    disabled: control.boolean("Disabled (message sending)", false, { when: { where: ["composer"] } }),
    clipboard: control.feature(
      "Clipboard",
      [
        { value: "available", label: "Available" },
        { value: "missing", label: "Host has no clipboard (no Copy)" },
        { value: "denied", label: "Write fails" },
      ],
      "available",
      { when: { where: ["message"] } },
    ),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "open", label: "Dialog open" },
        { value: "copied", label: "Copied (toast)" },
      ],
      "rest",
      { when: { where: ["message"] } },
    ),
    text: control.text("Pasted text", pastedLog, { multiline: true }),
    copies: control.quantity("Repeated", 1, [1, 4, 100], {
      help: "The text pasted this many times, for a long paste.",
    }),
  },
  presets: [
    { label: "Sent paste, dialog open", values: { where: "message", state: "open" } },
    {
      label: "One unbreakable line, dialog",
      values: { where: "message", state: "open", text: `${text.url}${text.identifier}${text.unbreakable}` },
    },
    { label: "Thousand-line paste, dialog", values: { where: "message", state: "open", copies: 100 } },
    { label: "Right-to-left", values: { where: "message", state: "open", text: `${shape.rtl}\n${shape.mixed}` } },
  ],
  platform: (ctx) =>
    ctx.is("clipboard", "missing")
      ? { writeClipboardText: undefined }
      : ctx.is("clipboard", "denied")
        ? { writeClipboardText: () => Promise.reject(new Error("The browser blocked clipboard access.")) }
        : {},
  render: (ctx) => {
    const pasted = Array.from({ length: Math.max(1, ctx.number("copies")) }, () => ctx.text("text")).join("\n")
    return ctx.is("where", "composer") ? (
      <div data-slot="composer">
        <PastedChip text={pasted} disabled={ctx.on("disabled")} onEdit={() => undefined} onRemove={() => undefined} />
      </div>
    ) : (
      <div data-slot="message-scroller-content">
        <PastedChip text={pasted} />
      </div>
    )
  },
  play: async (ctx, play) => {
    if (!ctx.is("where", "message") || ctx.is("state", "rest")) return
    await play.click('[aria-label="Open pasted text"]')
    await play.find("[role=dialog]")
    if (ctx.is("state", "open") || ctx.is("clipboard", "missing")) return
    await play.wait(300)
    await play.click("text=Copy")
    await holdToast(play)
  },
})
