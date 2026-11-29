import { IconDots } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Checkbox } from "@ren/ui/checkbox"
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { formatDate } from "@ren/ui/time"
import { TableCard, TableEmpty } from "../../../../src/components/page.js"
import { useRecorded } from "../../kit/data.js"
import { many, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

interface Member {
  id: string
  role: string
  createdAt: string
  user: { id: string; name: string; email: string }
}

const organization = "GET /auth/organization/get-full-organization?organizationId=org_01M8A7MYPCES7RAD7Z00PF2VBV"

export default story({
  title: "Table",
  section: "Data display",
  description:
    "The data table behind every list page in settings: members, invite links, keys, credentials, apps, channels, webhook requests, files. Rows come from the API; here, the recorded organization members, in the app's TableCard frame or bare.",
  source: ["packages/ui/src/components/table.tsx"],
  dropped:
    "Data and Account: loading, failure and permissions belong to each table's page story. Sorting is the caller's (aria-sort on a head).",
  width: 720,
  controls: {
    frame: control.select(
      "Frame",
      [
        { value: "card", label: "In TableCard (settings pages)" },
        { value: "bare", label: "Bare primitive" },
      ],
      "card",
    ),
    layout: control.select(
      "Column widths",
      [
        { value: "fixed", label: "Fixed (table-fixed, members)" },
        { value: "auto", label: "Auto (content decides)" },
      ],
      "fixed",
    ),
    selected: control.state(
      [
        { value: "none", label: "No row selected" },
        { value: "second", label: "Second row selected (data-state)" },
      ],
      "none",
      { label: "Selection" },
    ),
    checkboxes: control.boolean("Checkbox column", false),
    footer: control.boolean("Footer (TableFooter)", false),
    caption: control.boolean("Caption (TableCaption)", false),
    count: control.quantity("Rows", 6, [0, 1, 6, 24, 200]),
    name: control.text("First name", "", { help: "Empty: the recorded member's name." }),
    email: control.text("First email", "", { help: "Empty: the recorded member's email." }),
  },
  presets: [
    { label: "Empty", values: { count: 0 } },
    {
      label: "Long name and email",
      values: {
        name: text.sentences,
        email: "maximilian.alexander.von.hohenzollern-sigmaringen@a-very-long-company-domain.example.com",
      },
    },
    {
      label: "Narrow, fixed widths",
      values: { email: text.identifier },
      width: 400,
      note: "Fixed columns (w-1/4, w-24, w-32, w-15) take the whole width at 400px: the email column is left a few px wide and breaks every character onto its own line. The members table switches to narrower columns itself; a table that copies these classes does not.",
    },
    {
      label: "Unbreakable name, auto widths",
      values: { layout: "auto", name: text.unbreakable },
      note: "Cells do not wrap (whitespace-nowrap): an unbroken name widens its column and squeezes the email column.",
    },
    { label: "Right-to-left", values: { name: shape.rtl, email: shape.mixedLtr } },
  ],
  render: (ctx) => {
    const members = useRecorded<{ members: Member[] }>(organization).members
    const rows = many(members, ctx.number("count")).map((member, index) =>
      index === 0
        ? {
            ...member,
            user: {
              ...member.user,
              name: ctx.text("name") || member.user.name,
              email: ctx.text("email") || member.user.email,
            },
          }
        : member,
    )
    const columns = ctx.on("checkboxes") ? 6 : 5
    const table = (
      <Table className={ctx.is("layout", "fixed") ? "table-fixed" : undefined}>
        {ctx.on("caption") ? <TableCaption>{rows.length} members in Example</TableCaption> : null}
        <TableHeader>
          <TableRow>
            {ctx.on("checkboxes") ? (
              <TableHead className="w-10">
                <Checkbox aria-label="Select all" />
              </TableHead>
            ) : null}
            <TableHead className="w-1/4" aria-sort="ascending">
              Name
            </TableHead>
            <TableHead>Email</TableHead>
            <TableHead className="w-24">Role</TableHead>
            <TableHead className="w-32">Joined</TableHead>
            <TableHead className="w-15" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? <TableEmpty columns={columns}>No members match this search.</TableEmpty> : null}
          {rows.map((member, index) => (
            <TableRow key={member.id} data-state={ctx.is("selected", "second") && index === 1 ? "selected" : undefined}>
              {ctx.on("checkboxes") ? (
                <TableCell>
                  <Checkbox
                    aria-label={`Select ${member.user.name}`}
                    checked={ctx.is("selected", "second") && index === 1}
                  />
                </TableCell>
              ) : null}
              <TableCell className="truncate font-medium">{member.user.name}</TableCell>
              <TableCell className="[overflow-wrap:anywhere] whitespace-normal text-muted-foreground">
                {member.user.email}
              </TableCell>
              <TableCell className="capitalize">{member.role}</TableCell>
              <TableCell className="text-muted-foreground tabular-nums">{formatDate(member.createdAt)}</TableCell>
              <TableCell>
                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${member.user.name}`}>
                  <IconDots />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        {ctx.on("footer") ? (
          <TableFooter>
            <TableRow>
              <TableCell colSpan={columns - 1}>Total</TableCell>
              <TableCell className="tabular-nums">{rows.length}</TableCell>
            </TableRow>
          </TableFooter>
        ) : null}
      </Table>
    )
    return ctx.is("frame", "card") ? <TableCard>{table}</TableCard> : table
  },
})
