import { Badge } from "@ren/ui/badge"
import { Loading } from "@ren/ui/loading"
import { FileIcon } from "@ren/ui/file-icon"
import { IconFolder, IconTrash, IconDownload } from "@tabler/icons-react"
import { FileRow, FileTable, FileTableSample, rowLink } from "../../../../src/components/file-table.js"
import { TableEmpty } from "../../../../src/components/page.js"
import { RowMenu } from "../../../../src/components/row-menu.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const columns = {
  drive: [
    { label: "Date modified", className: "w-44" },
    { label: "File size", className: "w-32" },
  ],
  memory: [{ label: "File size", className: "w-32" }],
}

interface Entry {
  readonly name: string
  readonly folder: boolean
  readonly modified: string
  readonly size: string
}

const entries: ReadonlyArray<Entry> = [
  { name: "architecture", folder: true, modified: "—", size: "—" },
  { name: "runbooks", folder: true, modified: "—", size: "—" },
  { name: "q1-roadmap.md", folder: false, modified: "Nov 26, 2026", size: "959 B" },
  { name: "weekly-growth.csv", folder: false, modified: "Nov 25, 2026", size: "18 KB" },
  { name: "acme-msa-2026.pdf", folder: false, modified: "Nov 20, 2026", size: "1.5 MB" },
  { name: "launch-hero.jpg", folder: false, modified: "Nov 18, 2026", size: "2.9 KB" },
  { name: "tasks-2026-11.zip", folder: false, modified: "Nov 2, 2026", size: "48.2 MB" },
]

const rowsOf = (ctx: Ctx) =>
  Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const entry = entries[index % entries.length] ?? entries[0]!
    const name = index === 2 && ctx.text("name") ? ctx.text("name") : index < entries.length ? entry.name : entry.name.replace(/(\.\w+)?$/u, `-${index + 1}$1`)
    return { ...entry, name, key: `${entry.name}-${index}` }
  })

export default story({
  title: "File table",
  section: "Files and code",
  description:
    "The table of the Drive page, its artifacts and Memory: FileTable lays out a name column and the caller's columns (hidden under 768px), FileRow draws one entry with its icon, a link that fills the row (rowLink), a badge and a row menu, and FileTableSample is its loading sample.",
  source: ["packages/app/src/components/file-table.tsx"],
  dropped: "Data and Account: the caller loads the entries and decides the menu (Drive page and Memory stories).",
  width: 960,
  controls: {
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (sample rows)" },
      { value: "empty", label: "Empty (the caller's empty row)" },
    ]),
    layout: control.select(
      "Columns",
      [
        { value: "drive", label: "Drive (date and size)" },
        { value: "memory", label: "Memory (size)" },
      ],
      "drive",
    ),
    badge: control.boolean("A badge on the third row", false),
    menu: control.boolean("Row menus", true),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "menu", label: "Row menu open" },
    ]),
    name: control.text("Third row's name", ""),
    count: control.quantity("Rows", 7, [1, 7, 60]),
  },
  presets: [
    { label: "Memory, In every chat", values: { layout: "memory", badge: true, name: "MEMORY.md" } },
    { label: "Narrow (columns hide)", values: {}, width: 600 },
    {
      label: "Long name, narrow",
      values: { name: `${text.unbreakable}.md`, badge: true },
      width: 600,
      note: "The name truncates; the badge keeps its width.",
    },
    { label: "Right-to-left name", values: { name: `${shape.rtl}.md` } },
  ],
  render: (ctx) => {
    const shown = columns[ctx.get<keyof typeof columns>("layout")]
    if (ctx.is("data", "loading"))
      return (
        <Loading loading label="Loading files">
          <FileTableSample columns={shown} count={4} />
        </Loading>
      )
    return (
      <FileTable columns={shown}>
        {ctx.is("data", "empty") ? <TableEmpty columns={shown.length + 2}>This folder is empty.</TableEmpty> : null}
        {ctx.is("data", "empty")
          ? null
          : rowsOf(ctx).map((entry, index) => (
              <FileRow
                key={entry.key}
                media={entry.folder ? <IconFolder /> : <FileIcon name={entry.name} />}
                name={
                  <a href={`#${entry.name}`} className={rowLink}>
                    {entry.name}
                  </a>
                }
                badge={
                  ctx.on("badge") && index === 2 ? (
                    <Badge variant="secondary" className="shrink-0">
                      In every chat
                    </Badge>
                  ) : null
                }
                cells={ctx.is("layout", "drive") ? [entry.modified, entry.size] : [entry.size]}
                menu={
                  ctx.on("menu") && !entry.folder ? (
                    <RowMenu
                      label={`${entry.name} actions`}
                      className="flex text-muted-foreground"
                      items={[
                        { label: "Download", icon: IconDownload, onSelect: () => undefined },
                        {
                          label: "Delete",
                          icon: IconTrash,
                          onSelect: () => undefined,
                          confirm: { title: `Delete ${entry.name}?`, description: "You can’t undo this.", action: "Delete" },
                        },
                      ]}
                    />
                  ) : null
                }
              />
            ))}
      </FileTable>
    )
  },
  play: async (ctx, play) => {
    if (!ctx.is("state", "menu") || !ctx.on("menu")) return
    await play.click('[aria-label$=" actions"]')
  },
})
