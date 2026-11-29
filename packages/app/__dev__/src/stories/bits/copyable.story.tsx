import { Copyable } from "../../../../src/components/copyable.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Copyable field",
  section: "Forms",
  description:
    "A read-only field with a copy button (Copyable): a new inference key and its base URL, an organization or space invite link. The value comes from the create or invite response; copying goes through the host's clipboard and confirms with a toast.",
  source: ["packages/app/src/components/copyable.tsx"],
  dropped:
    "Data and Account: the caller passes the value and only shows the field to whoever created it. Quantity: one field.",
  width: 440,
  height: 260,
  controls: {
    state: control.state([
      { value: "rest", label: "At rest" },
      { value: "copied", label: "Copied (success toast)" },
      { value: "failed", label: "Clipboard refused (error toast)" },
      {
        value: "unsupported",
        label: "Host has no clipboard (click does nothing)",
        note: "When the host has no writeClipboardText the button stays live and nothing happens: no toast, no disabled state.",
      },
    ]),
    label: control.text("Label", "Link"),
    value: control.text("Value", "http://localhost:5173/join/inv_9f3c2b7a41d84e0b8c6f1a2e5d7b9c03"),
  },
  presets: [
    { label: "New key", values: { label: "Key", value: "ren_sk_live_8Qm2vX7pK4nR9tL1wZ6yB3cH5jD0fG8sA2eU" } },
    { label: "Base URL", values: { label: "Base URL", value: "https://api.useren.ai/v1/inference" } },
    { label: "Very long value, narrow", values: { value: text.url }, width: 280 },
    { label: "Right-to-left label", values: { label: shape.rtl } },
  ],
  platform: (ctx) =>
    ctx.is("state", "failed")
      ? { writeClipboardText: () => Promise.reject(new Error("Document is not focused.")) }
      : ctx.is("state", "unsupported")
        ? { writeClipboardText: undefined }
        : {},
  render: (ctx) => <Copyable id="story-copyable" label={ctx.text("label")} value={ctx.text("value")} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "rest")) return
    await play.click('[aria-label^="Copy "]')
    if (ctx.is("state", "unsupported")) return
    await play.hover(await play.find("[data-sonner-toast]", 4000))
  },
})
