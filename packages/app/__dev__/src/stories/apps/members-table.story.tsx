import { IconCube } from "@tabler/icons-react"
import { MembersTable, type MemberRow } from "../../../../src/components/members-table.js"
import { StatusBadge } from "../../../../src/components/status-badge.js"
import { useRecorded } from "../../kit/data.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids } from "./shared.js"

interface Organization {
  members: Array<{ userId: string; role: string; user: { name: string; email: string; image: string | null } }>
}

type Row = MemberRow & { role: string; pending: boolean }

const tints = ["#6975E2", "#3FA37C", "#D9822B", "#C2416B", "#2E8BC0", "#8E6CCB"] as const

const avatar = (index: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${tints[index % tints.length]}"/><circle cx="20" cy="16" r="7" fill="#fff" opacity=".85"/><rect x="8" y="26" width="24" height="16" rx="8" fill="#fff" opacity=".85"/></svg>`,
  )}`

const roleNames: Readonly<Record<string, string>> = { owner: "Owner", admin: "Admin", member: "Member" }

function Members(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const organization = useRecorded<Organization>(`GET /auth/organization/get-full-organization?organizationId=${ids.organization}`)
  const count = ctx.number("count")
  const rows = Array.from({ length: count }, (_unused, index): Row => {
    const member = organization.members[index % organization.members.length]!
    const person = people[index % people.length]!
    const round = Math.floor(index / organization.members.length)
    const recordedOne = round === 0
    const first = index === 0
    return {
      id: recordedOne ? member.userId : `${member.userId}-${index}`,
      name: first && ctx.text("name") ? ctx.text("name") : recordedOne ? member.user.name : `${person.name} ${round + 1}`,
      email: first && ctx.text("email") ? ctx.text("email") : recordedOne ? member.user.email : person.email,
      ...(ctx.on("images") ? { image: avatar(index) } : {}),
      you: member.userId === ids.me && recordedOne,
      ...(first && ctx.text("note") ? { note: ctx.text("note") } : {}),
      role: member.role,
      pending: index % 5 === 4,
    }
  })
  const organizationUse = ctx.is("usage", "organization")
  const admin = ctx.is("account", "admin")
  return (
    <MembersTable
      rows={rows}
      limit={ctx.number("limit") || undefined}
      column={
        organizationUse || ctx.is("column", "role")
          ? {
              heading: "Role",
              cell: (row) => (
                <span data-slot="role-badge" data-role={row.role} className="flex h-7 items-center text-muted-foreground">
                  {roleNames[row.role] ?? row.role}
                </span>
              ),
            }
          : {
              heading: "Status",
              cell: (row) =>
                row.pending ? <StatusBadge tone="neutral">Pending</StatusBadge> : <StatusBadge tone="ok">Active</StatusBadge>,
            }
      }
      {...(organizationUse
        ? {
            spaces: (row: Row) => (
              <span className="truncate text-muted-foreground">
                {row.you ? "General Space, Engineering, Growth" : "General Space"}
              </span>
            ),
            items: () => [{ label: "Add to spaces…", icon: IconCube, onSelect: () => undefined }],
          }
        : {})}
      remove={(row) =>
        row.you || !admin
          ? undefined
          : {
              title: organizationUse ? `Remove ${row.name}?` : `Remove ${row.name} from Engineering?`,
              description: organizationUse
                ? "They lose access to this organization and its spaces."
                : "They lose access to this space’s chats, apps and secrets.",
              action: "Remove member",
            }
      }
      onRemove={() =>
        ctx.is("state", "removing")
          ? new Promise(() => undefined)
          : ctx.is("state", "removeFailed")
            ? Promise.reject(new Error("Only an owner can remove another owner."))
            : Promise.resolve()
      }
      empty={ctx.text("empty")}
      stale={ctx.on("stale")}
    />
  )
}

export default story({
  title: "Members table",
  section: "Settings",
  description:
    "The people of the organization (Settings › Members: role and spaces columns, Add to spaces) or of one space (the space's Members tab: a status or role column), sortable by name, with a row menu that offers Remove to those allowed. Rows come from the organization (GET /auth/organization/get-full-organization) or the space's members.",
  source: ["packages/app/src/components/members-table.tsx"],
  dropped:
    "Data: the pages pass the rows (their loading samples and failures are in their page stories). The role picker of the members page is that page's own cell, not this table's.",
  width: 960,
  controls: {
    usage: control.select(
      "Used in",
      [
        { value: "space", label: "A space's Members tab" },
        { value: "organization", label: "Settings › Members (spaces column)" },
      ],
      "space",
    ),
    column: control.select(
      "Third column",
      [
        { value: "status", label: "Status (light theme)" },
        { value: "role", label: "Role (dark theme)" },
      ],
      "status",
      { when: { usage: ["space"] } },
    ),
    account: control.account([
      { value: "admin", label: "Admin (may remove)" },
      { value: "member", label: "Member (no Remove)" },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "sorted", label: "Sorted Z to A" },
      { value: "menu", label: "A row's menu open" },
      { value: "remove", label: "Remove: confirmation" },
      { value: "removing", label: "Remove: still removing" },
      { value: "removeFailed", label: "Remove: failed (stays open)" },
    ]),
    stale: control.boolean("Refreshing (dimmed)", false),
    images: control.boolean("Profile pictures", false),
    count: control.quantity("Members", 6, [0, 1, 6, 40, 200]),
    limit: control.number("Shown (limit)", 0, { min: 0, presets: [0, 3, 25], help: "0: no limit." }),
    name: control.text("First member's name", ""),
    email: control.text("First member's email", ""),
    note: control.text("Note after the name", "", { help: "The members page writes “Invited” here." }),
    empty: control.text("Empty text", "No members match “zzz”"),
  },
  presets: [
    { label: "Organization", values: { usage: "organization" } },
    { label: "Member's view", values: { account: "member", state: "menu" } },
    {
      label: "Long name and email",
      values: { name: people[5].name, email: people[5].email, note: "Invited" },
    },
    { label: "Unbreakable", values: { name: text.unbreakable, email: text.identifier }, width: 640 },
    { label: "Right-to-left", values: { name: shape.rtl, email: "user@example.com" } },
    { label: "Empty", values: { count: 0 } },
    { label: "Narrow", values: { usage: "organization" }, width: 560 },
  ],
  render: (ctx) => <Members ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || ctx.number("count") === 0) return
    await play.find("tbody tr td", 6000)
    if (state === "sorted") return play.click(await play.find("thead button"))
    const triggers = [...document.querySelectorAll<HTMLElement>('tbody button[aria-label$=" actions"]')]
    const trigger = triggers.at(1) ?? triggers.at(0)
    if (!trigger) throw new Error("play: no row menu")
    await play.click(trigger)
    if (state === "menu") return
    await play.click(await play.find("text=Remove"))
    if (state === "remove") return
    await play.click(await play.find("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type"))
  },
})
