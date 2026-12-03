import { ImageSet, ImageThumbnail, ImageTrigger } from "../../../../src/components/image-set.js"
import { blockImage } from "../../../../src/components/markdown-image.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, missingImage, screenshots } from "./assets.js"

const names = ["task-review.png", "app-catalog.png", "factory-flow.png", "chat-table.png"]
const shots = [screenshots.review, screenshots.catalog, screenshots.flow, screenshots.table]

function pastedChart() {
  const canvas = document.createElement("canvas")
  canvas.width = 960
  canvas.height = 540
  const draw = canvas.getContext("2d")
  if (!draw) return screenshots.review()
  draw.fillStyle = "#16161a"
  draw.fillRect(0, 0, 960, 540)
  const values = [412, 455, 430, 498, 521, 560, 602, 588, 640, 701]
  values.forEach((value, index) => {
    draw.fillStyle = index === values.length - 1 ? "#6975e2" : "#3b3d52"
    draw.fillRect(60 + index * 86, 500 - value * 0.6, 56, value * 0.6)
  })
  draw.fillStyle = "#e3e4e6"
  draw.font = "28px sans-serif"
  draw.fillText("Weekly signups", 60, 60)
  return canvas.toDataURL("image/png")
}

const nameOf = (ctx: Ctx, index: number) =>
  index === 0 && ctx.text("name") ? ctx.text("name") : `${names[index % names.length]?.replace(".png", "")}${index >= names.length ? `-${index + 1}` : ""}.png`

function Gallery(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const count = ctx.number("count")
  const pasted = ctx.is("source", "pasted") ? pastedChart() : undefined
  return (
    <ImageSet>
      <div className="flex max-w-[720px] flex-wrap gap-2 p-8">
        {Array.from({ length: count }, (_unused, index) => {
          const src =
            ctx.is("data", "broken") && index === 0
              ? missingImage()
              : (pasted ?? (shots[index % shots.length] ?? screenshots.review)())
          const name = nameOf(ctx, index)
          return ctx.is("source", "drive") ? (
            <ImageTrigger key={`${name}-${index}`} src={src} name={name} download={() => undefined}>
              <img src={src} alt={name} className="h-32 w-48 rounded-md border object-cover" />
            </ImageTrigger>
          ) : (
            <ImageThumbnail key={`${name}-${index}`} src={src} name={name} className={`${blockImage} h-32 w-48 object-cover`} />
          )
        })}
      </div>
    </ImageSet>
  )
}

const openAt: Readonly<Record<string, (count: number) => number>> = {
  first: () => 0,
  middle: (count) => Math.floor(count / 2),
  last: (count) => count - 1,
  actual: () => 0,
  copied: () => 0,
  copyFailed: () => 0,
}

export default story({
  title: "Image viewer",
  section: "Files and code",
  description:
    "Thumbnails that open in a full-window viewer (ImageViewer): the images of one ImageSet (a message, a reply's gallery, the composer) page with the arrows, and the bar copies and saves the image where the host can. A thumbnail is ImageThumbnail (Markdown images, with Retry when it fails) or an ImageTrigger around the caller's own picture (drive attachments, which download).",
  source: ["packages/app/src/components/image-set.tsx", "packages/app/src/components/image-viewer.tsx"],
  dropped:
    "Data and Account: the images come from the caller. Keyboard paging (arrows, Ctrl+C, Ctrl+S) does what the buttons do.",
  controls: {
    source: control.select(
      "Images",
      [
        { value: "markdown", label: "Links in Markdown (no Save)" },
        { value: "drive", label: "Drive attachments (Save downloads)" },
        { value: "pasted", label: "Pasted images, data URLs (Save to disk)" },
      ],
      "markdown",
    ),
    data: control.data([
      { value: "loaded", label: "Every image loads" },
      { value: "broken", label: "The first image fails (Retry)" },
    ]),
    clipboard: control.feature("Copy image", [
      { value: "works", label: "Host can copy images" },
      { value: "fails", label: "Copy fails" },
      { value: "none", label: "Host cannot copy images (no Copy)" },
    ]),
    state: control.state([
      { value: "closed", label: "Thumbnails" },
      { value: "first", label: "Viewer open on the first image" },
      { value: "middle", label: "Viewer open in the middle" },
      { value: "last", label: "Viewer open on the last image" },
      { value: "actual", label: "Viewer at actual size (clicked)" },
      { value: "copied", label: "Copied (toast)" },
      { value: "copyFailed", label: "Copy failed (toast; the host’s copy fails)" },
    ]),
    name: control.text("First image name", ""),
    count: control.quantity("Images", 3, [1, 3, 12]),
  },
  presets: [
    { label: "One image, open", values: { count: 1, state: "first" } },
    { label: "Long name, open", values: { name: text.sentences, state: "first" }, note: "The name truncates before Copy and Save; the position stays." },
    { label: "Unbreakable name, open", values: { name: text.unbreakable, state: "first" } },
    { label: "Right-to-left name, open", values: { name: shape.rtl, state: "first" } },
  ],
  overlay: true,
  width: 1280,
  height: 800,
  platform: (ctx) =>
    ctx.is("clipboard", "none")
      ? { copyImage: undefined }
      : ctx.is("clipboard", "fails") || ctx.is("state", "copyFailed")
        ? { copyImage: () => Promise.reject(new Error("The clipboard is not available.")) }
        : {},
  render: (ctx) => <Gallery ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    const at = openAt[state]
    if (!at) return
    await play.find("[data-slot=image-trigger]")
    const triggers = [...document.querySelectorAll<HTMLElement>("[data-slot=image-trigger]")]
    const target = triggers[at(triggers.length)]
    if (!target) throw new Error("play: no image to open")
    await play.click(target)
    const picture = await play.find("[role=dialog] img")
    if (state === "actual") return play.click(picture)
    if ((state === "copied" || state === "copyFailed") && !ctx.is("clipboard", "none")) {
      await play.click("text=Copy")
      await holdToast(play)
    }
  },
})
