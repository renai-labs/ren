import { useState } from "react"
import { useInfiniteQuery, useMutation, useQuery, type UseInfiniteQueryResult } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import { IconCopy } from "@tabler/icons-react"
import type { SpaceInfo, SpaceJoinRequestInfo, SpaceMemberInfo } from "@ren/client"
import { Search } from "@ren/schema/search"
import { RelativeTime } from "@ren/util/relative-time"
import { Button } from "@ren/ui/button"
import { CommandEmpty, CommandGroup, CommandItem } from "@ren/ui/command"
import { DialogFooter, DialogPanel } from "@ren/ui/dialog"
import { Loading } from "@ren/ui/loading"
import { toast } from "@ren/ui/sonner"
import { formatDateTime } from "@ren/ui/time"
import { ActionButton, InputField } from "../../components/action-form.js"
import { ConfirmButton } from "../../components/confirm-dialog.js"
import { RetryLoad } from "../../components/empty-state.js"
import {
  MemberDialog,
  MembersTable,
  useAddMembers,
  useInviteLink,
  useMemberDirectory,
  useMemberSearch,
} from "../../components/members-table.js"
import { PageActions, PageTabs, ViewTabs } from "../../components/page.js"
import { PersonAvatar } from "../../components/person-avatar.js"
import { Picker } from "../../components/picker.js"
import { PagedResource, resourcePages, ResourceTable, RowLabel } from "../../components/resource-table.js"
import { useToolbarSearch } from "../../components/toolbar-search.js"
import { TruncatedText } from "../../components/truncated-text.js"
import { feedback, reportFailure } from "../../lib/errors.js"
import { isRole, plural } from "../../lib/format.js"
import { Loader } from "../../lib/loader.js"
import { pageSize } from "../../lib/pagination.js"
import { Pages } from "../../lib/pages.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"
import { SpaceFrame } from "./space-frame.js"
import { useSpace } from "./use-space.js"

const route = getRouteApi("/_authed/_shell/spaces/$spaceId/members")

function InviteLinkDialog() {
  const invite = useInviteLink()
  const space = useSpace()
  const me = useMe()
  const [open, setOpen] = useState(false)
  const id = space.id
  const link = RouterContext.useRead((api) => api["space-invite-link"].get, { id }, { enabled: open, staleTime: 0 })
  const reset = RouterContext.useAction((api) => api["space-invite-link"].reset)
  return (
    <MemberDialog variant="secondary" onOpenChange={setOpen}>
      <DialogPanel
        title="Invite link"
        data-dialog="invite-link"
        description={`Anyone who opens this link joins ${space.name}.`}
      >
        {link.isLoadingError ? (
          <RetryLoad resource="the invite link" query={link} className="items-start" />
        ) : (
          <Loading loading={link.isPending} label="Loading invite link">
            <InputField
              id="space-invite-link"
              label="Link"
              value={link.data ? invite.url(link.data.token) : ""}
              hint={`Only for people in ${me.organization.name} · Used ${plural(link.data?.uses ?? 0, "time")}`}
              readOnly
            />
          </Loading>
        )}
        <DialogFooter>
          <ConfirmButton
            variant="ghost"
            data-footer="start"
            disabled={!link.data}
            onConfirm={() => reset.mutateAsync({ id }, feedback("Invite link reset", "Couldn’t reset the link"))}
            confirmation={{
              title: "Reset invite link?",
              description: "The old link stops working. Anyone who has it needs the new one.",
              action: "Reset link",
              working: "Resetting…",
            }}
          >
            Reset link
          </ConfirmButton>
          <Button disabled={!link.data || !invite.copy} onClick={() => invite.copy?.(link.data?.token ?? "")}>
            <IconCopy data-icon="inline-start" />
            Copy link
          </Button>
        </DialogFooter>
      </DialogPanel>
    </MemberDialog>
  )
}

type Directory = ReturnType<typeof useMemberDirectory>

function AddSpaceMemberDialog({ spaceId, directory }: { spaceId: string; directory: Directory }) {
  const { client } = RouterContext.useRouterContext()
  const [open, setOpen] = useState(false)
  const everyone = useQuery({ ...Pages.allSpaceMembers(client, spaceId), enabled: open })
  const joined = new Set(everyone.data?.map((row) => (row.status === "active" ? row.userId : row.email.toLowerCase())))
  const candidates = everyone.data
    ? [
        ...directory.members.filter((row) => !joined.has(row.id)),
        ...directory.pending
          .filter((invite) => !joined.has(invite.email.toLowerCase()))
          .map(({ email }) => ({ id: email, name: email, email: "Invited" })),
      ]
    : []
  const batch = useAddMembers(candidates, (row) =>
    "memberId" in row ? { spaceId, userId: row.id } : { spaceId, email: row.id },
  )
  const empty = candidates.length ? "No matching members." : "Everyone is already in this space."
  const add = async () => {
    const { added, failures } = await batch.save()
    const first = added[0]
    if (added.length > 1) toast.success(`${added.length} members added to space`)
    else if (first)
      toast.success(
        "memberId" in first ? `${first.name} added to space` : `${first.name} will join when they accept their invite`,
      )
    if (!failures.length) return setOpen(false)
    const message = failures.length === 1 ? "Couldn’t add the member" : `Couldn’t add ${failures.length} members`
    reportFailure(message)(failures[0]?.reason)
  }
  return (
    <MemberDialog add="Add members" open={open} onOpenChange={setOpen} reset={batch.reset} pending={batch.saving}>
      <Picker.Content
        title="Add members"
        description="Pick someone from the organization, or someone invited to it. Invited people join once they accept."
        cancelVariant="ghost"
        pending={batch.saving}
        disabled={!batch.count || everyone.isError}
        action={batch.count > 1 ? `Add ${batch.count} members` : "Add member"}
        onSubmit={() => void add()}
      >
        {everyone.isError ? (
          <RetryLoad resource="space members" query={everyone} />
        ) : (
          <Picker.SearchList placeholder="Search by name or email…">
            <CommandEmpty>{everyone.isPending ? "Loading…" : empty}</CommandEmpty>
            <CommandGroup className="p-0">
              {candidates.map((person) => (
                <CommandItem
                  key={person.id}
                  value={`${person.name} ${person.email}`}
                  data-checked={batch.picked.has(person.id)}
                  aria-checked={batch.picked.has(person.id)}
                  onSelect={() => batch.toggle(person.id)}
                >
                  <PersonAvatar {...person} />
                  {person.name}
                  <span className="text-muted-foreground">{person.email}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </Picker.SearchList>
        )}
      </Picker.Content>
    </MemberDialog>
  )
}

function useDecision(id: string, action: "approve" | "decline", success: string) {
  const mutation = useMutation({
    ...RouterContext.useRouterContext().api["space-join-request"][action].mutationOptions(),
    ...feedback(success, `Couldn’t ${action} the request`),
  })
  return { pending: mutation.isPending, onClick: () => mutation.mutate({ id }) }
}

function Decision({ request, space }: { request: SpaceJoinRequestInfo; space: SpaceInfo }) {
  const approve = useDecision(request.id, "approve", `${request.name} added to ${space.name}`)
  const decline = useDecision(request.id, "decline", `Declined ${request.name}`)
  return (
    <span className="flex justify-end gap-2">
      <ActionButton size="sm" variant="ghost" {...decline} disabled={approve.pending}>
        Decline
      </ActionButton>
      <ActionButton size="sm" variant="secondary" {...approve} disabled={decline.pending}>
        Approve
      </ActionButton>
    </span>
  )
}

type Roster<Row> = { space: SpaceInfo; list: UseInfiniteQueryResult<{ items: Row[] }> }

function SpaceRequests({ space, list }: Roster<SpaceJoinRequestInfo>) {
  const { query, toolbar } = useToolbarSearch("Search requests")
  return (
    <>
      <SpaceFrame.Tools>{toolbar}</SpaceFrame.Tools>
      <PagedResource resource="requests" list={list}>
        <ResourceTable
          fixed
          empty={Search.empty(query, "No requests to join")}
          selection={{
            label: "requests",
            name: (request) => request.name,
            copy: { "Copy email addresses": (request) => request.email },
          }}
          rows={list.data?.items.filter((row) => Search.matches(query, row.name, row.email, row.note)) ?? []}
          columns={{
            Person: {
              width: "w-1/3",
              cell: (request) => (
                <span className="flex min-w-0 items-center gap-3">
                  <PersonAvatar {...request} />
                  <RowLabel detail={request.email}>{request.name}</RowLabel>
                </span>
              ),
            },
            Note: {
              className: "text-muted-foreground",
              cell: (request) => (request.note ? <TruncatedText text={request.note} /> : "No note"),
            },
            Requested: {
              width: "w-28",
              className: "text-muted-foreground tabular-nums",
              cell: (request) => (
                <time dateTime={request.createdAt} title={formatDateTime(request.createdAt)}>
                  {RelativeTime.format(request.createdAt)}
                </time>
              ),
            },
            "": { width: "w-48", cell: (request) => <Decision request={request} space={space} /> },
          }}
        />
      </PagedResource>
    </>
  )
}

function SpaceMembers({ space, list }: Roster<SpaceMemberInfo>) {
  const me = useMe()
  const search = useMemberSearch("members")
  const directory = useMemberDirectory()
  const archive = RouterContext.useAction((api) => api["space-member"].archive)
  const remove = ({ id, name }: { id: string; name: string }) =>
    archive.mutateAsync({ id }, feedback(`${name} removed`, "Couldn’t remove the member"))
  const invited = new Map(
    directory.invitations
      .toReversed()
      .flatMap((invite) => (isRole(invite.role) ? [[invite.email.toLowerCase(), invite.role] as const] : [])),
  )
  const member = (row: SpaceMemberInfo) => {
    const { id, email } = row
    if (row.status === "pending")
      return { id, email, name: email, note: "Invited", role: invited.get(email.toLowerCase()) }
    return { ...row, you: row.userId === me.user.id, role: directory.member(row.userId)?.role }
  }
  return (
    <>
      <SpaceFrame.Tools>{search.tools}</SpaceFrame.Tools>
      <PageActions>
        {space.membershipId && space.kind === "shared" ? <InviteLinkDialog /> : null}
        {space.canAddMember ? <AddSpaceMemberDialog spaceId={space.id} directory={directory} /> : null}
      </PageActions>
      <PagedResource resource="members" list={list}>
        <MembersTable
          rows={
            list.data?.items.map(member).filter(search.matches) ?? search.sample(Math.min(space.memberCount, pageSize))
          }
          spaceName={space.name}
          onRemove={space.canRemoveMember ? remove : undefined}
          empty={search.filtered ? search.empty : Search.empty(search.query, "No members")}
        />
      </PagedResource>
    </>
  )
}

export function SpaceMembersTab() {
  const { client } = RouterContext.useRouterContext()
  const space = useSpace()
  const navigate = route.useNavigate()
  const tab = route.useSearch({ select: (search) => search.tab ?? "members" })
  const requests = useInfiniteQuery({
    ...Pages.spaceJoinRequests(client, space.id),
    ...Loader.required,
    select: resourcePages<SpaceJoinRequestInfo>,
  })
  const members = useInfiniteQuery({
    ...Pages.spaceMembers(client, space.id),
    ...Loader.required,
    select: resourcePages<SpaceMemberInfo>,
  })
  const reviewing = tab === "requests" && space.kind !== "private"
  return (
    <div className="flex flex-1 flex-col gap-4">
      {space.kind === "private" ? null : (
        <PageTabs>
          <ViewTabs
            value={tab}
            items={{ members: ["Members", members.data?.total], requests: ["Requests", requests.data?.total] }}
            onChange={(tab) => void navigate({ search: tab === "requests" ? { tab } : {}, replace: true })}
          />
        </PageTabs>
      )}
      {reviewing ? <SpaceRequests space={space} list={requests} /> : <SpaceMembers space={space} list={members} />}
    </div>
  )
}
