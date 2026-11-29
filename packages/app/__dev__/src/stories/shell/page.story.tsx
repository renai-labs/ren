import { IconArrowLeft, IconDots, IconPlus } from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { Button } from "@ren/ui/button"
import { Switch } from "@ren/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { Tabs } from "@ren/ui/tabs"
import {
  Page,
  PageActions,
  PageSkeleton,
  PageTabs,
  PageTabsList,
  PageTabsTrigger,
  Row,
  Rows,
  RowsSample,
  Section,
  SkeletonRows,
  StackedRow,
  TableCard,
  TableEmpty,
  TableSample,
  ToolbarSection,
} from "../../../../src/components/page.js"
import { ToolbarSearch } from "../../../../src/components/toolbar-search.js"
import { SpaceAvatar } from "../../../../src/components/resource-avatar.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const settingTitles = [
  "Default model",
  "Notifications",
  "Two-factor authentication",
  "Session timeout",
  "Data retention",
]

function Body(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const count = ctx.number("rows")
  const rowTitle = (index: number) =>
    index === 0 ? ctx.text("rowTitle") : (settingTitles[index % settingTitles.length] ?? "")
  const kind = ctx.get("body")
  if (kind === "table")
    return (
      <TableCard scroll={ctx.on("scroll")}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {count === 0 ? <TableEmpty columns={4}>No members match this search</TableEmpty> : null}
            {Array.from({ length: count }, (_unused, index) => {
              const person = people[index % people.length]!
              return (
                <TableRow key={index}>
                  <TableCell>{index === 0 ? ctx.text("rowTitle") : person.name}</TableCell>
                  <TableCell>{person.email}</TableCell>
                  <TableCell>{index === 0 ? "Owner" : "Member"}</TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon-sm" aria-label="Actions">
                      <IconDots />
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </TableCard>
    )
  if (kind === "stacked")
    return (
      <Rows>
        {Array.from({ length: Math.max(1, count) }, (_unused, index) => (
          <StackedRow
            key={index}
            title={rowTitle(index)}
            aside={<span className="text-xs text-muted-foreground">Saved</span>}
          >
            <p className="text-sm text-muted-foreground">{ctx.text("rowDescription")}</p>
          </StackedRow>
        ))}
      </Rows>
    )
  if (kind === "toolbar-section")
    return (
      <ToolbarSection title="Members" description="People who can use this space.">
        <PageTabs>
          <Tabs value="members">
            <PageTabsList>
              <PageTabsTrigger value="members" count={count}>
                Members
              </PageTabsTrigger>
              <PageTabsTrigger value="requests" count={2}>
                Requests
              </PageTabsTrigger>
            </PageTabsList>
          </Tabs>
        </PageTabs>
        <PageActions>
          <Button size="sm">
            <IconPlus data-icon="inline-start" />
            Add member
          </Button>
        </PageActions>
        <TableSample columns={["Name", "Email", "Role", ""]} count={count} />
      </ToolbarSection>
    )
  if (kind === "skeleton-rows") return <SkeletonRows count={count} label="Loading settings" />
  if (kind === "rows-sample") return <RowsSample count={count} />
  if (kind === "table-sample") return <TableSample columns={["Name", "Date modified", "File size", ""]} count={count} />
  const rows = (
    <Rows>
      {Array.from({ length: Math.max(1, count) }, (_unused, index) => (
        <Row
          key={index}
          title={rowTitle(index)}
          description={ctx.on("descriptions") ? ctx.text("rowDescription") : undefined}
          badge={index === 1 ? <Badge variant="secondary">Beta</Badge> : undefined}
          media={
            ctx.on("media") ? <SpaceAvatar space={{ kind: "shared", icon: "tabler:IconCode:azure" }} /> : undefined
          }
          indent={index === 2 && ctx.on("indent")}
        >
          {index % 2 === 0 ? (
            <Switch aria-label={rowTitle(index)} defaultChecked />
          ) : (
            <span className="text-sm text-muted-foreground">{ctx.text("rowValue")}</span>
          )}
        </Row>
      ))}
    </Rows>
  )
  if (kind === "sections")
    return (
      <>
        <Section
          title="Notifications"
          description="When Ren tells you something happened."
          action={
            <Button variant="outline" size="sm">
              Reset
            </Button>
          }
        >
          {rows}
        </Section>
        <Section title="Security">{rows}</Section>
      </>
    )
  return rows
}

export default story({
  title: "Page frame and rows",
  section: "Shell",
  description:
    "The frame of every grid and settings page (Page; PageSkeleton while loading): title, description, back link, media, menu, aside and actions, pills (PageTabs, PageTabsList, PageTabsTrigger with counts) and actions portalled in from the page body (PageActions), a leading line, the body and a footer. Bodies are built from Rows of Row or StackedRow, Section and ToolbarSection, and TableCard tables with TableEmpty; RowsSample, SkeletonRows and TableSample are the loading shapes. Dark mode draws width 'full' as a bar page.",
  source: ["packages/app/src/components/page.tsx"],
  dropped:
    "Data and Account: the page passes everything in. The loading look (Skullet) remembers the last shape it saw under a key, so the first loading view shows the sample and later ones the remembered shape.",
  overlay: true,
  width: 1180,
  height: 820,
  controls: {
    width: control.select(
      "Width",
      [
        { value: "column", label: "Column" },
        { value: "settings", label: "Settings (640px column in dark)" },
        { value: "wide", label: "Wide" },
        { value: "full", label: "Full (bar page in dark)" },
      ],
      "settings",
    ),
    header: control.select(
      "Header",
      [
        { value: "plain", label: "Title and description" },
        { value: "actions", label: "With actions" },
        { value: "aside", label: "With an aside" },
        { value: "media", label: "With media and a menu" },
      ],
      "actions",
    ),
    tabs: control.select(
      "Pills",
      [
        { value: "none", label: "None" },
        { value: "prop", label: "Passed as tabs" },
        { value: "portal", label: "Portalled from the body (PageTabs)" },
      ],
      "none",
    ),
    back: control.boolean("Back link", false),
    leading: control.boolean("Leading line (search)", false),
    footer: control.boolean("Footer", false),
    body: control.select(
      "Body",
      [
        { value: "rows", label: "Rows" },
        { value: "sections", label: "Sections of rows" },
        { value: "stacked", label: "Stacked rows" },
        { value: "table", label: "Table card" },
        { value: "toolbar-section", label: "Toolbar section" },
        { value: "rows-sample", label: "Rows sample (loading shape)" },
        { value: "skeleton-rows", label: "Skeleton rows" },
        { value: "table-sample", label: "Table sample (loading shape)" },
      ],
      "rows",
    ),
    descriptions: control.boolean("Row descriptions", true, { when: { body: ["rows", "sections"] } }),
    media: control.boolean("Row media", false, { when: { body: ["rows", "sections"] } }),
    indent: control.boolean("An indented row", false, { when: { body: ["rows", "sections"] } }),
    scroll: control.boolean("Table scrolls inside its card", false, { when: { body: ["table"] } }),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (Page loading)" },
      { value: "skeleton", label: "PageSkeleton" },
    ]),
    rows: control.quantity("Rows", 4, [0, 1, 4, 60]),
    title: control.text("Title", "Preferences"),
    description: control.text("Description", "Your profile, and how Ren looks and works for you."),
    rowTitle: control.text("First row title", "Interface font"),
    rowDescription: control.text("Row description", "Used for every label, menu and page."),
    rowValue: control.text("Row value", "SF Pro"),
  },
  presets: [
    {
      label: "Long title and description",
      values: { title: text.sentences, description: text.paragraph },
      note: "The description stays on one line and truncates (full text in its tooltip); the title wraps, and the page action drops to a line of its own under the description.",
    },
    { label: "Unbreakable row title", values: { rowTitle: text.unbreakable, rowValue: text.identifier } },
    {
      label: "Members table",
      values: { width: "wide", body: "table", tabs: "prop", header: "actions", title: "Members", rows: 12 },
      note: "The sixth member's long email widens the table past its card: the Role and actions columns scroll out of view.",
    },
    { label: "Empty table", values: { body: "table", rows: 0, width: "wide", title: "Members" } },
    { label: "Bar page with pills", values: { width: "full", tabs: "portal", body: "table", title: "Automations" } },
    { label: "Right-to-left", values: { title: shape.rtl, description: shape.mixed, rowTitle: shape.rtl } },
    { label: "Phone", values: { body: "rows" }, width: 390 },
  ],
  render: (ctx) => {
    const header = ctx.get("header")
    const width = ctx.get<"column" | "settings" | "wide" | "full">("width")
    const pills = (
      <Tabs value="all">
        <PageTabsList>
          <PageTabsTrigger value="all" count={ctx.number("rows")}>
            All
          </PageTabsTrigger>
          <PageTabsTrigger value="active">Active</PageTabsTrigger>
          <PageTabsTrigger value="archived" count={0}>
            Archived
          </PageTabsTrigger>
        </PageTabsList>
      </Tabs>
    )
    if (ctx.is("data", "skeleton"))
      return (
        <div className="flex h-full min-h-0 flex-col">
          <PageSkeleton
            title={ctx.text("title")}
            description={ctx.text("description") || undefined}
            width={width}
            tabs={ctx.is("tabs", "none") ? undefined : pills}
          />
        </div>
      )
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Page
          title={ctx.text("title")}
          description={ctx.text("description") || undefined}
          width={width}
          loading={ctx.is("data", "loading")}
          back={
            ctx.on("back") ? (
              <Button variant="ghost" size="sm">
                <IconArrowLeft data-icon="inline-start" />
                Back to channels
              </Button>
            ) : undefined
          }
          media={
            header === "media" ? (
              <SpaceAvatar space={{ kind: "shared", icon: "tabler:IconCode:azure" }} className="size-8" />
            ) : undefined
          }
          menu={
            header === "media" ? (
              <Button variant="ghost" size="icon-sm" aria-label="Space actions">
                <IconDots />
              </Button>
            ) : undefined
          }
          aside={header === "aside" ? <Badge variant="secondary">Pro plan</Badge> : undefined}
          actions={
            header === "actions" ? (
              <Button size="sm">
                <IconPlus data-icon="inline-start" />
                New item
              </Button>
            ) : undefined
          }
          tabs={ctx.is("tabs", "prop") ? pills : undefined}
          leading={ctx.on("leading") ? <ToolbarSearch label="Search" value="" onChange={() => undefined} /> : undefined}
          footer={
            ctx.on("footer") ? (
              <span className="text-xs text-muted-foreground">Changes save automatically.</span>
            ) : undefined
          }
        >
          {ctx.is("tabs", "portal") ? <PageTabs>{pills}</PageTabs> : null}
          <Body ctx={ctx} />
        </Page>
      </div>
    )
  },
})
