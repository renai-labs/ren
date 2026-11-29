import { Toaster, toast } from "@ren/ui/sonner"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const id = "workbench-toasts"

const titles = [
  "Link copied",
  "ENG-142 archived",
  "Could not save the space",
  "Uploading roadmap-q3.pdf",
  "Priya Raman is now an admin",
  "Webhook saved",
  "Chat started in the background",
  "Test run started",
] as const

type Kind = "default" | "success" | "info" | "warning" | "error" | "loading"

export default story({
  title: "Toast",
  section: "Overlays",
  description:
    "The app's one Toaster (mounted in App, bottom right) and the toast() calls every feature makes after an action: success, error with the server's message, loading while a file uploads, and an Undo action. The story renders its own Toaster with the same props so the position and stack can be changed.",
  source: ["packages/ui/src/components/sonner.tsx"],
  dropped:
    "Data and Account (toasts carry the caller's text). Auto-dismiss timing: every toast here stays until the state changes.",
  overlay: true,
  width: 1280,
  height: 720,
  controls: {
    kind: control.select(
      "Type",
      [
        { value: "success", label: "Success" },
        { value: "error", label: "Error" },
        { value: "default", label: "Plain (toast())" },
        { value: "loading", label: "Loading (upload)" },
        { value: "info", label: "Info (no caller today)" },
        { value: "warning", label: "Warning (no caller today)" },
      ],
      "success",
    ),
    description: control.boolean("Description", false),
    action: control.select(
      "Buttons",
      [
        { value: "none", label: "None" },
        { value: "action", label: "Action (Undo)" },
        { value: "both", label: "Cancel and action" },
      ],
      "none",
    ),
    position: control.select(
      "Position",
      ["bottom-right", "bottom-center", "bottom-left", "top-right", "top-center", "top-left"],
      "bottom-right",
    ),
    expand: control.boolean("Stack expanded (as on hover)", false),
    title: control.text("Title", "Link copied"),
    descriptionText: control.text("Description text", "The server is restarting. Try again in a minute."),
    count: control.quantity("Toasts", 1, [1, 3, 8]),
  },
  presets: [
    {
      label: "Failed action",
      values: { kind: "error", title: "Could not save the space", description: true },
    },
    { label: "Undo", values: { kind: "success", title: "Preferences reset to defaults", action: "action" } },
    { label: "Uploading", values: { kind: "loading", title: "Uploading roadmap-q3.pdf" } },
    { label: "A stack of 8, expanded", values: { count: 8, expand: true } },
    {
      label: "Everything long",
      values: { title: text.sentences, description: true, descriptionText: text.paragraph, action: "both" },
    },
    { label: "Unbreakable", values: { title: text.unbreakable, description: true, descriptionText: text.url } },
    { label: "Right-to-left", values: { title: shape.rtl, description: true, descriptionText: shape.mixed } },
    { label: "Narrow window", values: { description: true }, width: 390, height: 700 },
  ],
  render: (ctx) => (
    <Toaster
      id={id}
      position={ctx.get<"bottom-right" | "bottom-center" | "bottom-left" | "top-right" | "top-center" | "top-left">(
        "position",
      )}
      expand={ctx.on("expand")}
    />
  ),
  play: async (ctx, play) => {
    await play.wait(100)
    const kind = ctx.get<Kind>("kind")
    const show = kind === "default" ? toast : toast[kind]
    const count = Math.max(1, ctx.number("count"))
    Array.from({ length: count }, (_unused, step) => {
      const index = count - 1 - step
      const title = index === 0 ? ctx.text("title") : titles[index % titles.length]!
      show(title, {
        toasterId: id,
        duration: Number.POSITIVE_INFINITY,
        ...(ctx.on("description") ? { description: ctx.text("descriptionText") } : {}),
        ...(ctx.is("action", "action", "both") ? { action: { label: "Undo", onClick: () => undefined } } : {}),
        ...(ctx.is("action", "both") ? { cancel: { label: "Keep", onClick: () => undefined } } : {}),
      })
      return title
    })
    await play.wait(400)
  },
})
