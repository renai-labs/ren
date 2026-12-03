import { useState } from "react"
import { DriveImage, DriveSpace } from "../../../../src/components/drive-file.js"
import { ImageSet } from "../../../../src/components/image-set.js"
import { ImageViewer } from "../../../../src/components/image-viewer.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { fail, pending } from "../../kit/mock/fetch.js"
import { screenshots, driveLink } from "./assets.js"
import { ids } from "../spaces-core/shape.js"
const section = "Files and code",
  label = control.text("Image label", "Release review")
export default story({
  section,
  title: "Drive image thumbnail",
  source: ["packages/app/src/components/drive-file.tsx"],
  width: 400,
  controls: {
    label,
    path: control.text("Drive path", "review/release.png"),
    data: control.data(["ready", "link-loading", "link-missing", "invalid-image", "no-space"]),
    expanded: control.boolean("Open image viewer", false, { when: { data: ["ready"] } }),
  },
  api: (ctx) => ({
    "GET /drive/file": ctx.is("data", "link-loading")
      ? pending
      : ctx.is("data", "link-missing")
        ? fail("NotFoundError")
        : driveLink(ctx.is("data", "invalid-image") ? "data:image/png;base64,AQID" : screenshots.review()),
  }),
  render: (ctx) => (
    <DriveSpace value={ctx.is("data", "no-space") ? undefined : ids.engineering}>
      <ImageSet>
        <DriveImage path={ctx.text("path")} alt={ctx.text("label")} />
      </ImageSet>
    </DriveSpace>
  ),
  play: async (ctx, play) => {
    if (ctx.is("data", "ready") && ctx.on("expanded")) await play.click("[data-slot=image-trigger]")
  },
})
const images = [screenshots.review, screenshots.flow, screenshots.catalog, screenshots.table]
function Viewer({ ctx }: { ctx: Ctx }) {
  const items = Array.from({ length: ctx.number("count") }, (_, i) => ({
    key: String(i),
    name: (ctx.text("label") || "Release review") + (i ? ` ${i + 1}` : ""),
    src: images[i % images.length]!(),
    ...(ctx.on("downloadable") ? { download: () => undefined } : {}),
  }))
  const [key, set] = useState(
    ctx.is("position", "last")
      ? String(items.length - 1)
      : ctx.is("position", "middle")
        ? String(Math.floor(items.length / 2))
        : "0",
  )
  const [open, setOpen] = useState(true)
  return open ? <ImageViewer items={items} current={key} onCurrent={set} onClose={() => setOpen(false)} /> : null
}
export const viewer = story({
  title: "Full-screen image viewer",
  section,
  source: ["packages/app/src/components/image-viewer.tsx"],
  overlay: true,
  width: 1000,
  height: 740,
  controls: {
    label,
    count: control.quantity("Images", 3, [0, 1, 3, 10]),
    position: control.select("Position", ["first", "middle", "last"]),
    downloadable: control.boolean("Download action", true),
    clipboard: control.select("Clipboard", ["available", "unavailable", "failed"]),
    state: control.state(["view", "actual-size", "copy"]),
  },
  platform: (ctx) =>
    ctx.is("clipboard", "unavailable")
      ? { copyImage: undefined }
      : ctx.is("clipboard", "failed")
        ? {
            copyImage: async () => {
              throw new Error("Clipboard permission denied.")
            },
          }
        : {},
  render: (ctx) => <Viewer ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.number("count") === 0) return
    if (ctx.is("state", "actual-size")) await play.click("[role=dialog] img")
    if (ctx.is("state", "copy") && !ctx.is("clipboard", "unavailable")) await play.click("text=Copy")
  },
})
