import { Drive } from "@ren/schema/drive"
import { DriveSpace, driveFile } from "../../../../src/components/drive-file.js"
import { Markdown } from "../../../../src/components/markdown.js"
import { fail, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { driveLink, holdToast, screenshots } from "./assets.js"

const engineering = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const shots = [screenshots.review, screenshots.catalog, screenshots.flow, screenshots.table]

const commentOf = (ctx: Ctx) => {
  const name = ctx.text("name") || "heartbeat-spec.md"
  const images = Array.from(
    { length: ctx.number("images") },
    (_unused, index) =>
      `![${index === 0 ? ctx.text("image") : `reconnect-${index + 1}.png`}](${Drive.spaceLink(`tasks/REN-412/reconnect-${index + 1}.png`)})`,
  ).join("\n\n")
  return `Uploaded the spec as [${name}](${Drive.spaceLink(`architecture/${name}`)}) and what the composer shows while it reconnects:\n\n${images}`
}

export default story({
  title: "Drive file in a comment",
  section: "Files and code",
  description:
    "A drive link or image inside Markdown that a person wrote (task comments): a link opens the file through a signed download link, and DriveImage loads its inline link from /drive/file under the space that DriveSpace gives, then opens in the image viewer.",
  source: ["packages/app/src/components/drive-file.tsx"],
  dropped:
    "Account: the drive answers for anyone who can read the task. A link that downloads leaves the app (the host's redirect), so its success has nothing to show.",
  width: 640,
  controls: {
    data: control.data([
      { value: "loaded", label: "Image link loaded" },
      { value: "loading", label: "Image link loading (empty frame)" },
      { value: "failed", label: "Image not in the drive (“Couldn’t load …”)" },
      { value: "broken", label: "Link loaded, image fails to draw (Retry)" },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "openFailed", label: "Link clicked, the file is gone (toast)" },
    ]),
    name: control.text("File name", "heartbeat-spec.md"),
    image: control.text("Image name", "reconnect-state.png"),
    images: control.quantity("Images", 1, [0, 1, 2, 6]),
  },
  presets: [
    { label: "Long names, narrow", values: { name: `${text.identifier}.md`, image: `${text.unbreakable}.png` }, width: 320 },
    { label: "Right-to-left names", values: { name: `${shape.rtl}.md`, image: `${shape.rtl}.png` } },
  ],
  api: (ctx) => ({
    "GET /drive/file?disposition=attachment": ctx.is("state", "openFailed")
      ? fail("NotFoundError", "The file is not in the drive.")
      : driveLink(screenshots.review()),
    "GET /drive/file": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail("NotFoundError", "The file is not in the drive.")
        : (request: MockRequest) => {
            if (ctx.is("data", "broken")) return driveLink(`${screenshots.review()}.missing`)
            const index = Number(/reconnect-(\d+)/u.exec(request.query.get("path") ?? "")?.[1] ?? 1) - 1
            return driveLink((shots[index % shots.length] ?? screenshots.review)())
          },
  }),
  render: (ctx) => (
    <DriveSpace value={engineering}>
      <Markdown driveFile={driveFile} videos className="w-full text-md/6">
        {commentOf(ctx)}
      </Markdown>
    </DriveSpace>
  ),
  play: async (ctx, play) => {
    if (!ctx.is("state", "openFailed")) return
    await play.click("[data-slot=markdown] button:not([data-slot=image-trigger])")
    await holdToast(play)
  },
})
