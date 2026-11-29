import { IconDownload, IconRefresh, IconX } from "@tabler/icons-react"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@ren/ui/attachment"
import { FileIcon } from "@ren/ui/file-icon"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const picture = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6975E2"/><stop offset="1" stop-color="#1f2937"/></linearGradient></defs><rect width="160" height="120" fill="url(#g)"/><rect x="14" y="16" width="90" height="10" rx="3" fill="#ffffff" opacity=".8"/><rect x="14" y="34" width="132" height="6" rx="3" fill="#ffffff" opacity=".4"/><rect x="14" y="46" width="118" height="6" rx="3" fill="#ffffff" opacity=".4"/><rect x="14" y="70" width="60" height="34" rx="6" fill="#ffffff" opacity=".25"/></svg>',
)}`

const others = [
  { name: "delivery-retries.md", size: "4.2 KB" },
  { name: "webhook-failures.csv", size: "88 KB" },
  { name: "checkout-flow.png", size: "312 KB" },
  { name: "invoice-2026-04.pdf", size: "1.1 MB" },
  { name: "release-notes.docx", size: "26 KB" },
  { name: "brain.log", size: "2.4 MB" },
]

const states = ["done", "idle", "uploading", "processing", "error"] as const
type State = (typeof states)[number]

export default story({
  title: "Attachment",
  section: "Chat kit",
  description:
    "A file card: the composer's uploads and pasted text, the drive files on a person's message, and the files Ren wrote. It shows an icon or a thumbnail, the name, a size or status line, and its actions; the content comes from the caller's upload or drive file.",
  source: ["packages/ui/src/components/attachment.tsx"],
  dropped:
    "Data and Account (the caller passes the file). The vertical orientation and the xs size are not used in the app today; they are kept because the component offers them.",
  width: 720,
  controls: {
    state: control.state(
      [
        { value: "done", label: "Done (in the drive)" },
        { value: "idle", label: "Idle (dashed, not sent yet)" },
        { value: "uploading", label: "Uploading (shimmering name)" },
        { value: "processing", label: "Processing (shimmering name)" },
        { value: "error", label: "Failed (red border and status)" },
      ],
      "done",
    ),
    size: control.select("Size", ["default", "sm", "xs"], "sm"),
    orientation: control.select(
      "Orientation",
      [
        "horizontal",
        {
          value: "vertical",
          label: "Vertical",
          note: "The actions float over the media's top right corner: on a file icon they crowd the icon. Not used in the app.",
        },
      ],
      "horizontal",
    ),
    media: control.select(
      "Media (AttachmentMedia)",
      [
        { value: "icon", label: "File icon" },
        { value: "image", label: "Thumbnail" },
        { value: "none", label: "None" },
      ],
      "icon",
    ),
    describe: control.boolean("Status line (AttachmentDescription)", true),
    actions: control.select(
      "Actions (AttachmentActions)",
      [
        { value: "download", label: "Download (a sent file)" },
        { value: "remove", label: "Remove (in the composer)" },
        { value: "retry", label: "Retry and remove (a failed upload)" },
        { value: "none", label: "None" },
      ],
      "download",
    ),
    disabled: control.boolean("Actions disabled (sending)", false),
    trigger: control.boolean("Opens a preview (AttachmentTrigger)", true, {
      help: "The whole card is a button; it gets a hover tint and a focus ring.",
    }),
    count: control.quantity("Files (AttachmentGroup)", 1, [1, 3, 7, 24]),
    name: control.text("File name", "webhook-retries-design.pdf"),
    description: control.text("Status line", "1.4 MB", { when: { describe: [true] } }),
  },
  presets: [
    {
      label: "Uploading in the composer",
      values: { state: "uploading", actions: "remove", description: "Uploading · 1.4 MB", trigger: false },
    },
    {
      label: "Upload failed",
      values: { state: "error", actions: "retry", description: "The file is larger than 25 MB.", trigger: false },
    },
    { label: "Deleted from the drive", values: { state: "error", actions: "none", description: "Not in the drive", trigger: false } },
    { label: "Image thumbnail", values: { media: "image", name: "checkout-flow.png", description: "312 KB" } },
    { label: "Vertical card", values: { orientation: "vertical", media: "image", size: "default" } },
    {
      label: "A row of files, narrow",
      values: { count: 7 },
      width: 360,
      note: "The group scrolls sideways with snap points and faded edges; there is no visible scrollbar.",
    },
    { label: "Long name", values: { name: `${text.sentences}.pdf` } },
    { label: "Unbreakable name", values: { name: `${text.unbreakable}.tar.gz` }, width: 360 },
    { label: "Right-to-left", values: { name: `${shape.rtl}.pdf`, description: shape.mixed } },
  ],
  render: (ctx) => {
    const state = ctx.get<State>("state")
    const size = ctx.get<"default" | "sm" | "xs">("size")
    const orientation = ctx.get<"horizontal" | "vertical">("orientation")
    const files = [
      { name: ctx.text("name"), size: ctx.text("description") },
      ...Array.from({ length: Math.max(0, ctx.number("count") - 1) }, (_unused, index) => others[index % others.length]!),
    ]
    return (
      <AttachmentGroup>
        {files.map((file, index) => {
          const first = index === 0
          const image = ctx.is("media", "image") && (first || file.name.endsWith(".png"))
          const actions = first ? ctx.get("actions") : "download"
          return (
            <Attachment
              key={`${index}-${file.name}`}
              state={first ? state : "done"}
              size={size}
              orientation={orientation}
            >
              {ctx.is("media", "none") ? null : image ? (
                <AttachmentMedia variant="image">
                  <img src={picture} alt="" />
                </AttachmentMedia>
              ) : (
                <AttachmentMedia>
                  <FileIcon name={file.name} />
                </AttachmentMedia>
              )}
              <AttachmentContent>
                <AttachmentTitle>{file.name}</AttachmentTitle>
                {ctx.on("describe") ? (
                  <AttachmentDescription className="tabular-nums">{file.size}</AttachmentDescription>
                ) : null}
              </AttachmentContent>
              {ctx.on("trigger") ? <AttachmentTrigger aria-label={`Open ${file.name}`} /> : null}
              {actions === "none" ? null : (
                <AttachmentActions>
                  {actions === "download" ? (
                    <AttachmentAction aria-label={`Download ${file.name}`} disabled={first && ctx.on("disabled")}>
                      <IconDownload />
                    </AttachmentAction>
                  ) : null}
                  {actions === "retry" ? (
                    <AttachmentAction aria-label={`Retry ${file.name}`} disabled={first && ctx.on("disabled")}>
                      <IconRefresh />
                    </AttachmentAction>
                  ) : null}
                  {actions === "remove" || actions === "retry" ? (
                    <AttachmentAction aria-label={`Remove ${file.name}`} disabled={first && ctx.on("disabled")}>
                      <IconX />
                    </AttachmentAction>
                  ) : null}
                </AttachmentActions>
              )}
            </Attachment>
          )
        })}
      </AttachmentGroup>
    )
  },
})
