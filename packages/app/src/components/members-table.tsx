import { Fragment, useState, type ReactNode } from "react"
import { IconArrowDown, IconArrowUp, IconLink, IconPlus, IconShield, IconUserMinus } from "@tabler/icons-react"
import { Search } from "@ren/schema/search"
import type { SpaceMemberCreateInput } from "@ren/client"
import { FilterMatch } from "@ren/util/filter-match"
import { Button } from "@ren/ui/button"
import { Dialog, DialogTrigger } from "@ren/ui/dialog"
import { useCopy } from "../lib/use-copy.js"
import { useMembers } from "../lib/use-members.js"
import { useOrganization } from "../lib/use-organization.js"
import { Platform } from "../platform/platform.js"
import { RouterContext } from "../lib/router-context.js"
import { isRole, roleLabel } from "../lib/format.js"
import { Picker } from "./picker.js"
import { ClearFilters, useToolbarSearch } from "./toolbar-search.js"
import { FilterMenu, sameFilters, type Filters } from "./filter-menu.js"
import { roles } from "./settings-shared.js"
import { PersonAvatar } from "./person-avatar.js"
import { RowMenu, type RowMenuItem } from "./row-menu.js"
import { ResourceTable } from "./resource-table.js"

export type MemberRow = {
  id: string
  name: string
  email: string
  image?: string | null | undefined
  role?: string | undefined
  you?: boolean | undefined
  note?: string | undefined
}

const beforeAt = /(?=@)/u
const roleFilter = [{ key: "role", label: "Role", any: "Any", icon: IconShield, options: roles }]

export const sampleMembers = (count: number) =>
  Array.from({ length: count }, (_, index): MemberRow => ({
    id: `sample-${index}`,
    name: "Team member",
    email: "member@company.com",
  }))

export function useMemberDirectory() {
  const invitations = useOrganization().invitations
  return { ...useMembers(), invitations, pending: invitations.filter((invite) => invite.status === "pending") }
}

export function useCreateMembership() {
  const { api } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  return (payload: SpaceMemberCreateInput["payload"]) => write(api["space-member"].create, { payload })
}

export function useAddMembers<Row extends { id: string }>(
  rows: Row[],
  payload: (row: Row) => SpaceMemberCreateInput["payload"],
) {
  const create = useCreateMembership()
  const batch = Picker.useBatch()
  const chosen = rows.filter((row) => batch.picked.has(row.id))
  return { ...batch, count: chosen.length, save: () => batch.save(chosen, (row) => create(payload(row))) }
}

export function MemberDialog(props: {
  add?: string
  variant?: "secondary"
  open?: boolean
  pending?: boolean
  reset?: () => void
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  const change = (open: boolean) => {
    if (props.pending) return
    if (!open) props.reset?.()
    props.onOpenChange?.(open)
  }
  return (
    <Dialog open={props.open} onOpenChange={change}>
      <DialogTrigger title={props.add ?? "Invite link"} render={<Button variant={props.variant} />}>
        {props.add ? <IconPlus /> : <IconLink />}
        <span className="@max-sm/head:sr-only">{props.add ?? "Invite link"}</span>
      </DialogTrigger>
      {props.children}
    </Dialog>
  )
}

export function useInviteLink() {
  const platform = Platform.usePlatform()
  const url = (token: string) => `${platform.appUrl}/join/${token}`
  const copy = useCopy("Couldn’t copy the link")
  return {
    url,
    copy: copy && ((token: string) => copy(url(token), "Link copied")),
  }
}

export function RoleBadge(props: { role: string | undefined }) {
  return props.role && isRole(props.role) ? (
    <span data-slot="role-badge" data-role={props.role} className="flex h-7 items-center text-muted-foreground">
      {roleLabel[props.role]}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  )
}

type SearchRow = Pick<MemberRow, "email" | "role"> & { name?: string }

export function useMemberSearch(tab: "members" | "invitations" | "links") {
  const noun = tab === "links" ? "invite links" : tab
  const { query, toolbar, setQuery } = useToolbarSearch(`Search ${noun}`)
  const [filters, setFilters] = useState<Filters>({})
  const matches = (row: SearchRow) => Search.matches(query, row.name, row.email)
  const clear = () => {
    setFilters({})
    setQuery("")
  }
  return {
    query,
    filtered: !sameFilters(filters, {}),
    sample: (count: number) => sampleMembers(count).filter(matches),
    matches: (row: SearchRow) => FilterMatch.passes(filters, { role: row.role ? [row.role] : [] }) && matches(row),
    empty: <ClearFilters message={Search.empty(query, `No ${noun} match these filters`)} onClear={clear} />,
    tools: (
      <>
        {toolbar}
        {tab === "links" ? null : (
          <FilterMenu properties={roleFilter} label={`Filter ${noun}`} value={filters} onChange={setFilters} />
        )}
      </>
    ),
  }
}

export function MembersTable<Row extends MemberRow>(props: {
  rows: Row[]
  viewerId?: string
  paged?: boolean
  column?: { heading: string; cell: (row: Row) => ReactNode }
  spaces?: ((row: Row) => ReactNode) | undefined
  items?: ((row: Row) => ReadonlyArray<RowMenuItem>) | undefined
  spaceName?: string
  onRemove?: ((row: Row) => Promise<unknown>) | undefined
  empty: ReactNode
}) {
  const [descending, setDescending] = useState(false)
  const space = props.spaceName
  const you = (row: Row) => row.you || row.id === props.viewerId
  const description =
    space === undefined
      ? "They lose access to this organization and its spaces."
      : "They lose access to this space’s chats, apps and secrets."
  const actions = (row: Row) => {
    const items = props.items?.(row) ?? []
    if (you(row) || !props.onRemove) return items
    const title = `Remove ${row.name}${space === undefined ? "" : ` from ${space}`}?`
    const confirm = { title, description, action: "Remove member" }
    return [...items, { label: "Remove", icon: IconUserMinus, confirm, onSelect: () => props.onRemove?.(row) }]
  }
  return (
    <ResourceTable
      fixed
      className="@container/members"
      stale={false}
      selection={{
        label: "members",
        name: (member) => member.name,
        copy: { "Copy email addresses": (member) => member.email, "Copy names": (member) => member.name },
      }}
      empty={props.empty}
      rows={props.rows.toSorted((a, b) => a.name.localeCompare(b.name) * (descending ? -1 : 1))}
      paged={props.paged}
      columns={{
        Name: {
          width: "w-1/4",
          sort: descending ? "descending" : "ascending",
          header: (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 px-2 text-sm font-normal text-muted-foreground"
              onClick={() => setDescending((current) => !current)}
            >
              Name
              {descending ? <IconArrowDown /> : <IconArrowUp />}
            </Button>
          ),
          cell: (row) => (
            <span className="flex min-w-0 items-center gap-3">
              <PersonAvatar name={row.name} image={row.image} />
              <span className="truncate" title={row.name}>
                {row.name}
              </span>
              {you(row) ? <span className="text-xs text-muted-foreground">You</span> : null}
              {row.note ? <span className="text-xs text-muted-foreground">{row.note}</span> : null}
            </span>
          ),
        },
        Email: {
          className: "[overflow-wrap:anywhere] whitespace-normal text-muted-foreground",
          cell: (row) =>
            row.email.split(beforeAt).map((part, index) => (
              <Fragment key={part}>
                {index > 0 ? <wbr /> : null}
                {part}
              </Fragment>
            )),
        },
        [props.column?.heading ?? "Role"]: {
          width: "w-36",
          cell: props.column?.cell ?? ((row) => <RoleBadge role={row.role} />),
        },
        Spaces: props.spaces ? { width: "w-1/5", cell: props.spaces } : false,
        "": { width: "w-15", cell: (row) => <RowMenu label={`${row.name} actions`} items={actions(row)} /> },
      }}
    />
  )
}
