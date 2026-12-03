import type { SessionMessage } from "@ren/schema/session/message"
import { MediaPlayer } from "../../../../src/components/media-player.js"
import { MediaLoading, MediaUnavailable } from "../../../../src/components/media-unavailable.js"
import { fail, pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { documents, driveLink, holdToast, missingImage, toneWav } from "./assets.js"

const engineering = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"

const fileOf = (ctx: Ctx): SessionMessage.DriveFile => {
  const video = ctx.is("kind", "video")
  const name = ctx.text("name") || (video ? "reconnect-after-sleep.webm" : "standup-2026-11-26.wav")
  return {
    path: `chats/ses_01M8BEHYK7K898QET03YXT23GB/outputs/${name}`,
    name,
    mime: video ? "video/webm" : "audio/wav",
    size: ctx.number("size"),
  }
}

export default story({
  title: "Media player",
  section: "Files and code",
  description:
    "A video or audio file of the space's drive, played inline where a chat attaches or outputs it: the native player under a caption with the name, the size and a download button. The signed link comes from /drive/file; one player plays at a time and they share mute.",
  source: ["packages/app/src/components/media-player.tsx"],
  dropped:
    "Account: the drive answers for anyone in the chat. A download that works leaves the app (the host's redirect). An expired link that a refresh renews resumes where it was, which looks like playing on.",
  width: 480,
  controls: {
    kind: control.select("Kind", ["video", "audio"], "video"),
    data: control.data([
      { value: "loaded", label: "Ready to play" },
      { value: "loading", label: "Link loading (placeholder)" },
      { value: "failed", label: "Cannot play (alert)" },
      { value: "gone", label: "Not in the drive" },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "downloadFailed", label: "Download failed (toast)" },
    ]),
    name: control.text("File name", ""),
    size: control.number("Size (bytes)", 19_474, { presets: [0, 2036, 19_474, 48_220_416, 9_999_999_999] }),
  },
  presets: [
    { label: "Audio", values: { kind: "audio", size: 2036 } },
    { label: "Long name, narrow", values: { name: `${text.unbreakable}.webm` }, width: 320 },
    { label: "Right-to-left name", values: { name: `${shape.rtl}.webm` } },
    { label: "Audio cannot play", values: { kind: "audio", data: "failed" } },
  ],
  api: (ctx) => ({
    "GET /drive/file?disposition=attachment": fail("UnavailableError", "The drive is not reachable right now."),
    "GET /drive/file": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "gone")
        ? fail("NotFoundError", "The file is not in the drive.")
        : () => driveLink(ctx.is("data", "failed") ? missingImage() : ctx.is("kind", "video") ? documents.webm() : toneWav()),
  }),
  render: (ctx) => <MediaPlayer spaceId={engineering} file={fileOf(ctx)} kind={ctx.get<"video" | "audio">("kind")} />,
  play: async (ctx, play) => {
    if (ctx.is("data", "failed")) await play.find('[data-slot=media-player] [role=alert]', 6000)
    if (!ctx.is("state", "downloadFailed") || ctx.is("data", "gone")) return
    await play.click('[aria-label^="Download "]')
    await holdToast(play)
  },
})

export const Unavailable = story({
  title: "Image unavailable",
  section: "Files and code",
  description:
    "The frame an image takes when it cannot show (MediaUnavailable: a reason and, where it can, Retry) or while it loads (MediaLoading). Chat attachments, workspace images and Markdown galleries use it.",
  source: ["packages/app/src/components/media-unavailable.tsx"],
  dropped: "Data and Account: the caller decides the reason and whether Retry is offered.",
  controls: {
    state: control.state([
      { value: "unavailable", label: "Unavailable" },
      { value: "loading", label: "Loading (MediaLoading)" },
    ]),
    retry: control.boolean("Offers Retry", true, { when: { state: ["unavailable"] } }),
    reason: control.text("Reason", "Couldn't load", { when: { state: ["unavailable"] } }),
    title: control.text("Tooltip", "", { when: { state: ["unavailable"] }, help: "The caller's title, e.g. the file's path." }),
  },
  presets: [
    { label: "Not in the drive", values: { reason: "Not in the drive", retry: false } },
    { label: "Long reason", values: { reason: text.sentences } },
    { label: "Unbreakable reason", values: { reason: text.unbreakable } },
    { label: "Right-to-left", values: { reason: shape.rtl } },
  ],
  render: (ctx) =>
    ctx.is("state", "loading") ? (
      <MediaLoading />
    ) : (
      <MediaUnavailable
        reason={ctx.text("reason")}
        {...(ctx.text("title") ? { title: ctx.text("title") } : {})}
        onRetry={ctx.on("retry") ? () => undefined : undefined}
      />
    ),
})
