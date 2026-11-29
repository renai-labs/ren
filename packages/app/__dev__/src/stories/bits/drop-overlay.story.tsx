import { DropOverlay } from "../../../../src/components/drop-overlay.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const files = ["launch-plan.md", "webhook-retries.ts", "customer-export.csv", "q3-review.pdf", "brand-assets.zip"]

export default story({
  title: "Drop overlay",
  section: "Files and code",
  description:
    "The dashed frame that covers the window while files are dragged over it (DropOverlay): Drive's “Drop files to upload” and the composer's “Drop files to attach”, with the limits under the title. It shows from the window's drag events and hands the dropped files to the caller.",
  source: ["packages/app/src/components/drop-overlay.tsx"],
  dropped:
    "Data and Account: the caller passes the copy and decides what a drop does. Quantity: the overlay is the same for one file or many. A drag of text or a link shows nothing (only files).",
  overlay: true,
  width: 960,
  height: 600,
  controls: {
    state: control.state([
      { value: "dragging", label: "Files dragged over the window" },
      { value: "idle", label: "No drag (hidden)" },
      { value: "text", label: "Text dragged (hidden)" },
    ]),
    title: control.text("Title", "Drop files to upload"),
    detail: control.text("Detail", "Into the top folder, up to 50 MB each"),
  },
  presets: [
    { label: "Composer", values: { title: "Drop files to attach", detail: "Up to 10 files, 50 MB each" } },
    { label: "Long folder name", values: { detail: `Into ${text.url}, up to 50 MB each` } },
    { label: "Long folder name, narrow", values: { detail: `Into ${text.unbreakable}, up to 50 MB each` }, width: 360 },
    { label: "Right-to-left", values: { title: shape.rtl, detail: shape.mixed } },
  ],
  render: (ctx) => (
    <div className="flex flex-col gap-2 p-8 text-sm">
      <h1 className="text-lg font-medium">Drive</h1>
      <ul className="flex flex-col gap-1 text-muted-foreground">
        {files.map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
      <DropOverlay title={ctx.text("title")} detail={ctx.text("detail")} onFiles={() => undefined} />
    </div>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "idle")) return
    const transfer = new DataTransfer()
    if (ctx.is("state", "text")) transfer.setData("text/plain", "launch-plan.md")
    else transfer.items.add(new File(["# Launch plan"], "launch-plan.md", { type: "text/markdown" }))
    window.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: transfer }))
    await play.wait(200)
  },
})
