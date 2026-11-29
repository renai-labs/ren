import { FileIcon } from "@ren/ui/file-icon"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const catalog = [
  "README.md",
  "AGENTS.md",
  "package.json",
  "tsconfig.json",
  "pnpm-lock.yaml",
  "prompt-input.tsx",
  "runtime.ts",
  "index.js",
  "styles.css",
  "index.html",
  "main.go",
  "lib.rs",
  "app.py",
  "server.rb",
  "Program.cs",
  "Main.java",
  "Build.kt",
  "deploy.sh",
  "config.toml",
  "docker-compose.yml",
  "Dockerfile",
  ".env",
  "schema.sql",
  "data.sqlite",
  "report.pdf",
  "proposal.docx",
  "budget.xlsx",
  "metrics.csv",
  "roadmap.pptx",
  "screenshot.png",
  "photo.heic",
  "logo.svg",
  "demo.mp4",
  "standup.m4a",
  "archive.zip",
  "notes.txt",
  "fix.patch",
  "book.epub",
  "unknown.xyz",
  "Makefile",
]

const mimes = [
  { value: "none", label: "None (from the name)" },
  { value: "image/png", label: "image/png" },
  { value: "application/pdf", label: "application/pdf" },
  { value: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "A spreadsheet" },
  { value: "video/mp4", label: "video/mp4" },
  { value: "audio/mpeg", label: "audio/mpeg" },
  { value: "application/zip", label: "application/zip" },
  { value: "text/plain", label: "text/plain" },
]

export default story({
  title: "File icon",
  section: "Files and code",
  description:
    "The coloured glyph for a file, chosen from its name (a known file name, then its extension) and, when the name says nothing, its MIME type. It sits on attachments, the file tree, drive rows and the composer's file mentions.",
  source: ["packages/ui/src/components/file-icon.tsx"],
  dropped: "Data and Account (the caller passes a name). State: the icon has none.",
  width: 720,
  controls: {
    show: control.select(
      "Show",
      [
        { value: "one", label: "One file" },
        { value: "catalog", label: "Every kind the app knows" },
      ],
      "one",
    ),
    size: control.select(
      "Size",
      [
        { value: "size-4", label: "16px (default: tree, rows)" },
        { value: "size-6", label: "24px (attachments)" },
        { value: "size-3.5", label: "14px (inline mentions)" },
      ],
      "size-4",
    ),
    mime: control.select("MIME type", mimes, "none", {
      help: "Only used when the name gives no icon, as for a file with no extension.",
      when: { show: ["one"] },
    }),
    count: control.quantity("Files", 40, [1, 12, 40], { when: { show: ["catalog"] } }),
    name: control.text("File name", "webhook-retries.ts", { when: { show: ["one"] } }),
  },
  presets: [
    { label: "Every kind, 24px", values: { show: "catalog", size: "size-6" } },
    { label: "No extension, image MIME", values: { name: "upload", mime: "image/png" } },
    { label: "No extension, no MIME", values: { name: "upload" } },
    { label: "Unbreakable name", values: { name: `${text.unbreakable}.md` } },
    { label: "Right-to-left name", values: { name: `${shape.rtl}.pdf` } },
  ],
  render: (ctx) => {
    const size = ctx.get("size")
    if (ctx.is("show", "one")) {
      const mime = ctx.get("mime")
      return (
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <FileIcon name={ctx.text("name")} mime={mime === "none" ? undefined : mime} className={size} />
          <span className="min-w-0 truncate">{ctx.text("name")}</span>
        </div>
      )
    }
    return (
      <ul className="grid gap-x-4 gap-y-2 text-sm" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        {catalog.slice(0, ctx.number("count")).map((name) => (
          <li key={name} className="flex min-w-0 items-center gap-2">
            <FileIcon name={name} className={size} />
            <span className="min-w-0 truncate text-muted-foreground">{name}</span>
          </li>
        ))}
      </ul>
    )
  },
})
