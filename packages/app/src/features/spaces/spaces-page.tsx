import {
  IconCheck,
  IconClock,
  IconEye,
  IconLock,
  IconPin,
  IconPinnedOff,
  IconUserPlus,
  IconUsers,
} from "@tabler/icons-react"
import { FilterMatch } from "@ren/util/filter-match"
import { Search } from "@ren/schema/search"
import { useState, type ReactNode } from "react"
import { useInfiniteQuery, useMutation } from "@tanstack/react-query"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import type { SpaceInfo } from "@ren/client"
import { AvatarGroup } from "@ren/ui/avatar"
import { Loading } from "@ren/ui/loading"
import { formatDate, formatDateTime } from "@ren/ui/time"
import { SpaceJoinRequest } from "@ren/schema/space-join-request"
import { Button } from "@ren/ui/button"
import { Dialog } from "@ren/ui/dialog"
import { FilterMenu, sameFilters, type Filters } from "../../components/filter-menu.js"
import { ClearFilters, useToolbarSearch } from "../../components/toolbar-search.js"
import { Page, TableLoading, ViewTabs } from "../../components/page.js"
import { pageLayouts } from "../../lib/page-layout.js"
import { NextPage } from "../../components/load-more.js"
import { pageSize } from "../../lib/pagination.js"
import { spaceLink } from "../../lib/navigation.js"
import { isJoined, spacePicker } from "../../lib/use-spaces.js"
import { actionsColumn, resourcePages, ResourceTable } from "../../components/resource-table.js"
import { Pages } from "../../lib/pages.js"
import { NewSpaceDialog } from "../../components/new-space-dialog.js"
import { RouterContext } from "../../lib/router-context.js"
import { Loader } from "../../lib/loader.js"
import { SpaceFrame } from "./space-frame.js"
import { sampleMembers } from "../../components/members-table.js"
import { PersonAvatar } from "../../components/person-avatar.js"
import { ResourceAvatar, SpaceAvatar } from "../../components/resource-avatar.js"
import { ActionButton, OptionalNote } from "../../components/action-form.js"
import { SpaceMenu } from "../../components/space-menu.js"
import { applyToRows } from "../../components/row-selection.js"
import { feedback } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { useMe } from "../../lib/use-me.js"
import { isPersonal, usePinnedSpaces } from "../../lib/use-pinned-spaces.js"
import { FormDialogContent } from "../../components/form-dialog-content.js"

const route = getRouteApi("/_authed/_shell/spaces/")

const visibility = [
  {
    key: "visibility",
    label: "Visibility",
    any: "All spaces",
    icon: IconEye,
    single: true,
    options: [
      { value: "shared", label: "Shared", icon: IconUsers },
      { value: "private", label: "Private", icon: IconLock },
    ],
  },
]

const membership = [
  {
    key: "membership",
    label: "Membership",
    any: "All spaces",
    icon: IconUsers,
    single: true,
    options: [
      { value: "joined", label: "Joined", icon: IconCheck },
      { value: "other", label: "Not joined", icon: IconUserPlus },
    ],
  },
]

export function SpacesPage() {
  const { api, client, queryClient } = RouterContext.useRouterContext()
  const tab = route.useSearch({ select: (search) => search.tab ?? "your" })
  const navigate = route.useNavigate()
  const pickerKey = api.space.list.queryOptions(spacePicker).queryKey
  const list = useInfiniteQuery({
    ...Pages.spaces(client),
    select: resourcePages<SpaceInfo>,
    initialData: () => {
      const picked = queryClient.getQueryData(pickerKey)
      return picked && picked.total <= picked.items.length
        ? { pages: [{ ...picked, pageSize, items: picked.items.slice(0, pageSize) }], pageParams: [1] }
        : undefined
    },
    initialDataUpdatedAt: () => queryClient.getQueryState(pickerKey)?.dataUpdatedAt,
    ...Loader.required,
  })
  const [creating, setCreating] = useState(false)
  const [byTab, setByTab] = useState<Record<string, Filters>>({})
  const filters = byTab[tab] ?? {}
  const setFilters = (next: Filters) => setByTab((prev) => ({ ...prev, [tab]: next }))
  const { query, setQuery, toolbar } = useToolbarSearch("Search spaces")
  const browsing = tab === "all"
  const spaces = list.data?.items.filter(
    (space) =>
      (browsing ? space.kind === "shared" : isJoined(space)) &&
      Search.matches(query, space.name, space.description) &&
      FilterMatch.passes(filters, { visibility: [space.kind], membership: [isJoined(space) ? "joined" : "other"] }),
  )
  const empty = () => {
    if (query.trim())
      return (
        <ClearFilters message={`No spaces match “${query.trim()}”`} label="Clear search" onClear={() => setQuery("")} />
      )
    if (!sameFilters(filters, {}))
      return <ClearFilters message="No spaces match these filters" onClear={() => setFilters({})} />
    return browsing ? "No shared spaces yet." : "You’re not in any space yet."
  }
  return (
    <SpaceFrame name="spaces">
      <Page
        {...pageLayouts.spaces}
        title="Spaces"
        tabs={
          <ViewTabs
            value={tab}
            items={{ your: "Your spaces", all: "All spaces" }}
            onChange={(tab) => void navigate({ search: tab === "all" ? { tab } : {}, replace: true })}
          />
        }
        actions={
          <>
            {toolbar}
            <FilterMenu
              label="Filter spaces"
              properties={browsing ? membership : visibility}
              value={filters}
              onChange={setFilters}
            />
          </>
        }
      >
        <SpaceFrame.Add label="New space" onClick={() => setCreating(true)} />
        <NewSpaceDialog open={creating} onOpenChange={setCreating} />
        <TableLoading resource="spaces" pending={!spaces} columns={["Name", "Members", "Updated", ""]}>
          <SpacesTable spaces={spaces ?? []} browsing={browsing} empty={empty()} />
        </TableLoading>
        <NextPage list={list} />
      </Page>
    </SpaceFrame>
  )
}

function Members({ space }: { space: SpaceInfo }) {
  const people = RouterContext.useRead((api) => api["space-member"].list, {
    spaceId: space.id,
    status: "active",
    page: 1,
    pageSize: 3,
  })
  const shown = people.isPending
    ? sampleMembers(Math.min(space.memberCount, 3))
    : (people.data?.items ?? []).filter((member) => member.status === "active")
  const remaining = space.memberCount - shown.length
  const label = plural(space.memberCount, "member")
  if (!shown.length) return label
  return (
    <Loading loading={people.isPending} label="Loading space members">
      <span className="flex min-w-0 items-center gap-(--ui-gutter) text-xs tabular-nums" aria-label={label}>
        <AvatarGroup className="shrink-0 -space-x-1 *:data-[slot=avatar]:bg-card *:data-[slot=avatar]:ring-card">
          {shown.map((member) => (
            <PersonAvatar key={member.id} {...member} title={member.name} size={6} />
          ))}
          {remaining > 0 ? (
            <ResourceAvatar
              icon={null}
              className="size-6"
              person
              title={label}
              fallback={<span data-many={remaining > 9 ? "" : undefined}>+{remaining}</span>}
            />
          ) : null}
        </AvatarGroup>
      </span>
    </Loading>
  )
}

export function JoinSpace({ space, onJoined }: { space: SpaceInfo; onJoined?: () => void }) {
  const me = useMe()
  const { api } = RouterContext.useRouterContext()
  const join = useMutation({
    ...api["space-member"].create.mutationOptions(),
    ...feedback(`Joined ${space.name}`, "Could not join the space", onJoined),
  })
  const size = onJoined ? "sm" : "default"
  if (!space.canJoin) return <AskToJoin space={space} size={size} />
  const payload = { spaceId: space.id, userId: me.user.id }
  const onClick = () => join.mutate({ payload })
  return (
    <ActionButton size={size} variant={onJoined ? "outline" : "default"} pending={join.isPending} onClick={onClick}>
      {onJoined ? "Join" : "Join space"}
    </ActionButton>
  )
}

function SpacesTable(props: { spaces: ReadonlyArray<SpaceInfo>; browsing: boolean; empty: ReactNode }) {
  const { api, platform } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  const viewer = useMe().user
  const pins = usePinnedSpaces()
  const navigate = useNavigate()
  const open = (space: SpaceInfo) => void navigate(spaceLink(space.id))
  const actions = (space: SpaceInfo) => {
    const joined = isJoined(space)
    return (
      <span className="flex items-center justify-between gap-2">
        {joined && props.browsing ? (
          <span className="flex items-center gap-1 text-xs">
            <IconCheck className="size-3.5 @max-lg:hidden" />
            Joined
          </span>
        ) : null}
        {joined ? (
          <SpaceMenu space={space} pinned={pins.isPinned(space.id)} onPin={(on) => pins.pin([space], { on })} />
        ) : (
          <JoinSpace space={space} onJoined={() => open(space)} />
        )}
      </span>
    )
  }
  return (
    <ResourceTable
      fixed
      empty={props.empty}
      rows={pins.order(props.spaces)}
      selection={{
        label: "spaces",
        name: (space) => space.name,
        copy: { "Copy links": (space) => `${platform.appUrl}/spaces/${space.id}` },
        actions: (spaces) => {
          if (!spaces.every((space) => isJoined(space) && !isPersonal(space))) return []
          const on = spaces.some((space) => !pins.isPinned(space.id))
          return [
            {
              label: on ? "Pin" : "Unpin",
              icon: on ? IconPin : IconPinnedOff,
              onSelect: () => pins.pin(spaces, { on }),
            },
          ]
        },
        remove: {
          action: "Archive",
          allowed: (space) => space.canArchive,
          description: "Members lose access. Only the API can restore archived spaces.",
          run: (spaces) =>
            applyToRows(
              spaces,
              (space) => write(api.space.archive, { id: space.id }),
              `${plural(spaces.length, "space")} archived`,
            ),
        },
      }}
      onOpen={open}
      columns={{
        Name: {
          cell: (space) => (
            <span className="flex min-w-0 items-center gap-(--ui-space-xl)">
              <SpaceAvatar
                space={space}
                inline
                className="size-(--ui-icon) shrink-0 rounded-sm text-muted-foreground"
              />
              <Link
                {...spaceLink(space.id)}
                title={space.name}
                onClick={(event) => event.stopPropagation()}
                className="block min-w-0 truncate rounded-sm text-foreground outline-none focus-visible:underline"
              >
                {space.name}
              </Link>
              {pins.isPinned(space.id) && !isPersonal(space) ? (
                <IconPin aria-label="Pinned" className="size-3.5 shrink-0 text-muted-foreground" />
              ) : null}
              {space.description ? (
                <span className="ms-(--ui-space-xs) max-w-1/2 truncate ui-hint" title={space.description}>
                  {space.description}
                </span>
              ) : null}
            </span>
          ),
        },
        Members: {
          width: "w-40",
          cell: (space) => {
            if (space.kind === "private") return "Only you"
            if (!isJoined(space)) return plural(space.memberCount, "member")
            if (space.memberCount !== 1) return <Members space={space} />
            const name = viewer.name || viewer.email
            return (
              <span className="flex items-center gap-(--ui-gutter) ui-ink-secondary">
                <PersonAvatar name={name} image={viewer.image} size={4} />
                <span className="truncate" title={name}>
                  {name}
                </span>
              </span>
            )
          },
        },
        Updated: {
          width: "w-30",
          cell: (space) => (
            <time dateTime={space.updatedAt} title={formatDateTime(space.updatedAt)} className="tabular-nums">
              {formatDate(space.updatedAt)}
            </time>
          ),
        },
        [props.browsing ? "Status" : ""]: actionsColumn(actions, props.browsing ? "w-42" : "w-15"),
      }}
    />
  )
}

function AskToJoin({ space, size }: { space: SpaceInfo; size: "default" | "sm" }) {
  const requests = RouterContext.useRouterContext().api["space-join-request"]
  const [open, setOpen] = useState(false)
  const cancel = useMutation(requests.cancel.mutationOptions())
  const create = useMutation({
    ...requests.create.mutationOptions(),
    ...feedback(`Asked to join ${space.name}`, "Could not send the request", () => setOpen(false)),
  })
  const id = space.joinRequestId
  if (id) {
    const result = feedback(`Request to join ${space.name} cancelled`, "Could not cancel the request")
    const onClick = () => cancel.mutate({ id }, result)
    return (
      <span className="flex items-center gap-1">
        <span className="flex items-center gap-1 text-foreground" title="Requested">
          <IconClock className="size-3.5" />
          <span className="@max-lg:sr-only">Requested</span>
        </span>
        <ActionButton variant="ghost" size={size} pending={cancel.isPending} onClick={onClick}>
          Cancel
        </ActionButton>
      </span>
    )
  }
  if (!space.canRequestJoin) return null
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size={size} variant="outline" onClick={() => setOpen(true)}>
        Ask to join
      </Button>
      <FormDialogContent
        title={`Ask to join ${space.name}`}
        description="A member of the space can approve or decline your request."
        submit="Send request"
        pending={create.isPending}
        fields="group"
        onSubmit={(_, read) => {
          const note = read("note")
          create.mutate({ spaceId: space.id, ...(note ? { note } : {}) })
        }}
      >
        <OptionalNote
          label="Note"
          id="join-request-note"
          name="note"
          maxLength={SpaceJoinRequest.maximumNoteLength}
          placeholder="Why would you like to join?"
        />
      </FormDialogContent>
    </Dialog>
  )
}
