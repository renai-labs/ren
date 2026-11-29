import { IconCube } from "@tabler/icons-react"
import { useState } from "react"
import { PersonAvatar } from "../../../../src/components/person-avatar.js"
import { ResourceAvatar } from "../../../../src/components/resource-avatar.js"
import { ResourceIconPicker } from "../../../../src/components/resource-icon-picker.js"
import { after, fail, pending } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { control, story, type Ctx } from "../../kit/story.js"

const picture =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6975E2"/><stop offset="1" stop-color="#2BB3A3"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><circle cx="32" cy="26" r="11" fill="#fff" fill-opacity=".85"/><rect x="14" y="41" width="36" height="16" rx="8" fill="#fff" fill-opacity=".85"/></svg>',
  )

const values = {
  none: null,
  glyph: "tabler:IconRocket:violet",
  emoji: ":🚀",
  image: picture,
} as const

const failing = new Set(["saveFailed"])
const holding = new Set(["saving"])

function Picker(props: { ctx: Ctx; value: string | null }) {
  const [value, setValue] = useState<string | null>(props.value)
  const ctx = props.ctx
  const photo = ctx.is("caller", "photo")
  const state = ctx.get("state")
  return (
    <ResourceIconPicker
      label={photo ? "Your photo" : "Space icon"}
      className={photo ? "rounded-full" : "rounded-lg"}
      value={value}
      disabled={ctx.is("account", "member")}
      onChange={(next) =>
        holding.has(state)
          ? new Promise(() => undefined)
          : failing.has(state)
            ? new Promise((_resolve, reject) =>
                setTimeout(() => reject(new Error("You no longer have access to this space.")), 300),
              )
            : new Promise((resolve) =>
                setTimeout(() => {
                  setValue(next)
                  resolve(undefined)
                }, 300),
              )
      }
    >
      {photo ? (
        <PersonAvatar name="QA main-1126" image={value} size={9} />
      ) : (
        <ResourceAvatar icon={value} fallback={<IconCube />} className="size-9 rounded-lg" />
      )}
    </ResourceIconPicker>
  )
}

const files = {
  good: () => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "logo.png", { type: "image/png" }),
  large: () => new File([new Uint8Array(600 * 1024)], "photo.png", { type: "image/png" }),
  pdf: () => new File(["%PDF-1.7"], "brief.pdf", { type: "application/pdf" }),
}

async function choose(play: Play, file: File) {
  const input = await play.find('[data-slot=popover-content] input[type="file"]')
  if (!(input instanceof HTMLInputElement)) throw new Error("play: the upload input is not an input")
  const transfer = new DataTransfer()
  transfer.items.add(file)
  input.files = transfer.files
  input.dispatchEvent(new Event("change", { bubbles: true }))
  await play.wait(200)
}

const tabFor: Readonly<Record<string, string>> = {
  icons: "Icons",
  iconNoMatch: "Icons",
  color: "Icons",
  saving: "Icons",
  saveFailed: "Icons",
  emoji: "Emoji",
  emojiNoMatch: "Emoji",
  upload: "Upload",
  dragging: "Upload",
  uploading: "Upload",
  uploadFailed: "Upload",
  refusedType: "Upload",
  refusedSize: "Upload",
}

export default story({
  title: "Icon and photo picker",
  section: "Pickers",
  description:
    "The popover behind a space's, agent's or organization's icon and your own photo: a coloured glyph, an emoji or an uploaded image, with Remove when one is set. It opens on the tab of the current kind; an upload is POST /icons, then the caller saves the URL and the popover closes.",
  source: ["packages/app/src/components/resource-icon-picker.tsx"],
  dropped:
    "Data: the icon list and the emoji set are bundled (the emoji load lazily, a moment's spinner). Content and Quantity: the glyphs and emoji are the product's own; the label is one of four fixed strings.",
  controls: {
    caller: control.select(
      "Where",
      [
        { value: "space", label: "Space, agent or organization icon (rounded square)" },
        { value: "photo", label: "Your photo, Preferences (circle)" },
      ],
      "space",
    ),
    value: control.select(
      "Current icon",
      [
        { value: "none", label: "None (no Remove)" },
        { value: "glyph", label: "Violet rocket glyph (opens on Icons)" },
        { value: "emoji", label: "Emoji 🚀 (opens on Emoji)" },
        { value: "image", label: "Uploaded image (opens on Upload)" },
      ],
      "glyph",
    ),
    account: control.account(
      [
        { value: "admin", label: "Can change it" },
        { value: "member", label: "Cannot change it (trigger disabled)" },
      ],
      "admin",
    ),
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Open on its own tab" },
      { value: "icons", label: "Icons tab" },
      { value: "color", label: "Icons tab, Coral chosen" },
      { value: "iconNoMatch", label: "Icons tab, search matches nothing" },
      { value: "emoji", label: "Emoji tab" },
      { value: "emojiNoMatch", label: "Emoji tab, search matches nothing" },
      { value: "upload", label: "Upload tab" },
      { value: "dragging", label: "Upload tab, a file dragged over the window" },
      { value: "uploading", label: "Uploading (spinner, buttons disabled)" },
      { value: "uploadFailed", label: "Upload failed (inline message)" },
      { value: "refusedType", label: "Refused: not an image" },
      { value: "refusedSize", label: "Refused: larger than 512 KB" },
      { value: "saving", label: "Picked a glyph, still saving (everything disabled)" },
      { value: "saveFailed", label: "Save failed (inline message, popover stays)" },
    ]),
  },
  presets: [
    { label: "Your photo, uploaded image", values: { caller: "photo", value: "image", state: "open" } },
    { label: "Nothing set yet", values: { value: "none", state: "open" } },
  ],
  api: (ctx) => ({
    "POST /icons": ctx.is("state", "uploading")
      ? pending
      : ctx.is("state", "uploadFailed")
        ? () => after(300, fail("UnavailableError", "Storage is unavailable right now."))
        : () => after(300, { url: picture }),
  }),
  render: (ctx) => {
    const value = ctx.get<keyof typeof values>("value")
    return <Picker key={`${value}-${ctx.get("caller")}-${ctx.get("state")}`} ctx={ctx} value={values[value]} />
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed") || ctx.is("account", "member")) return
    await play.click("[data-slot=popover-trigger]")
    await play.find("[data-slot=popover-content]")
    const state = ctx.get("state")
    const tab = tabFor[state]
    if (!tab) return
    await play.click(`text=${tab}`)
    if (state === "color") return play.click('[aria-label="Coral"]')
    if (state === "iconNoMatch") return play.type("zzzz", 'input[aria-label="Search icons"]')
    if (state === "emoji" || state === "emojiNoMatch") {
      await play.find('[data-slot=popover-content] button[aria-label="rocket"]', 6000)
      if (state === "emojiNoMatch") await play.type("zzzz", 'input[aria-label="Search emoji"]')
      return
    }
    if (state === "dragging") {
      const transfer = new DataTransfer()
      transfer.items.add(files.good())
      window.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: transfer }))
      return play.wait(100)
    }
    if (state === "uploading" || state === "uploadFailed") return choose(play, files.good())
    if (state === "refusedType") return choose(play, files.pdf())
    if (state === "refusedSize") return choose(play, files.large())
    if (state === "saving" || state === "saveFailed") {
      await play.click('[data-slot=popover-content] button[aria-label="Building"]')
      await play.wait(500)
    }
  },
})
