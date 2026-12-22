import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import { IconBan, IconCopy, IconCube, IconMailForward } from "@tabler/icons-react"
import type { OrganizationInviteLinkInfo } from "@ren/client"
import { Search } from "@ren/schema/search"
import { DialogPanel } from "@ren/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@ren/ui/field"
import { toast } from "@ren/ui/sonner"
import { formatDate, formatShortDate } from "@ren/ui/time"
import { TextareaField, useSubmission } from "../../components/action-form.js"
import { Copyable, CopyResult, IssueForm } from "../../components/copyable.js"
import { useConfirmation, type Confirmation } from "../../components/confirm-dialog.js"
import { RetryLoad } from "../../components/empty-state.js"
import { FormDialogContent, OpenForm } from "../../components/form-dialog-content.js"
import {
  MemberDialog,
  MembersTable,
  RoleBadge,
  useAddMembers,
  useCreateMembership,
  useInviteLink,
  useMemberDirectory,
  useMemberSearch,
} from "../../components/members-table.js"
import { Page, ViewTabs } from "../../components/page.js"
import { ResourceTable } from "../../components/resource-table.js"
import { RowMenu, type RowMenuItem } from "../../components/row-menu.js"
import { Choice, roleOptions } from "../../components/settings-shared.js"
import { SpacesField, useInviteSpaces } from "../../components/spaces-field.js"
import { TruncatedText } from "../../components/truncated-text.js"
import { authKeys } from "../../lib/auth.js"
import { errorMessage, feedback } from "../../lib/errors.js"
import { isRole, plural, type Role } from "../../lib/format.js"
import { settingsPages } from "../../lib/page-layout.js"
import { Pages } from "../../lib/pages.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"
import type { Member } from "../../lib/use-members.js"
import { useCanAdminister } from "../../lib/use-organization.js"
import { generalSpace, useSpaces } from "../../lib/use-spaces.js"
import { Keyboard } from "../../platform/keyboard.js"

const route = getRouteApi("/_authed/_shell/settings/_admin/members")

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
const emailSeparators = /[,;\n]+/u
const angledEmail = /<([^<>]+)>/u
const whitespace = /\s+/u

const withArticle: Record<Role, string> = { owner: "an owner", admin: "an admin", member: "a member" }
type Invitation = ReturnType<typeof useMemberDirectory>["pending"][number]
const roleOf = (invite: Invitation) => (isRole(invite.role) ? invite.role : "member")
const spaceNames = (link: OrganizationInviteLinkInfo) => link.spaces.map((space) => space.name)

const inviteMenu = (label: string, action: RowMenuItem, onSelect: RowMenuItem["onSelect"], confirm: Confirmation) => (
  <RowMenu label={label} items={[action, { label: "Revoke", icon: IconBan, onSelect, confirm }]} />
)

function useAdmin(me: ReturnType<typeof useMe>, myRole: Role | undefined) {
  const { auth, queryClient } = RouterContext.useRouterContext()
  if (!useCanAdminister()) return
  const organizationId = me.organization.id
  const organization = auth.organization
  const refresh = () =>
    // ast-grep-ignore: no-manual-invalidation -- members and invitations change through Better Auth
    queryClient.invalidateQueries({ queryKey: authKeys.organization(organizationId) })
  const change = async (
    request: Promise<{ error: { message?: string | undefined } | null }>,
    success: string,
    failure: string,
    undo?: () => void,
  ) => {
    const { error } = await request
    await refresh()
    if (error) toast.error(failure, { description: error.message, duration: Infinity })
    else toast.success(success, undo ? { duration: Infinity, action: { label: "Undo", onClick: undo } } : undefined)
  }
  const changeRole = (member: Member, role: Role): Promise<void> =>
    change(
      organization.updateMemberRole({ memberId: member.memberId, role, organizationId }),
      `${member.name} is now ${withArticle[role]}`,
      "Couldn’t change role",
      () => void changeRole({ ...member, role }, member.role),
    )
  const invite = (email: string, role: Role, { resend } = { resend: false }) =>
    organization.inviteMember({ email, role, organizationId, resend })
  const canManage = (role: Role) => role !== "owner" || myRole === "owner"
  return {
    roles: roleOptions.filter((option) => canManage(option.value)),
    canEdit: (member: Member) => member.id !== me.user.id && canManage(member.role),
    changeRole,
    refresh,
    invite,
    remove: (member: Member) =>
      change(
        organization.removeMember({ memberIdOrEmail: member.memberId, organizationId }),
        `${member.name} removed from organization`,
        "Couldn’t remove member",
      ),
    actions: (row: Invitation) => {
      const email = row.email
      const resend = () =>
        change(
          invite(email, roleOf(row), { resend: true }),
          `Invitation resent to ${email}`,
          "Couldn’t resend invitation",
        )
      const revoke = () =>
        change(
          organization.cancelInvitation({ invitationId: row.id }),
          `Invitation to ${email} revoked`,
          "Couldn’t revoke invitation",
        )
      return inviteMenu("Invitation actions", { label: "Resend", icon: IconMailForward, onSelect: resend }, revoke, {
        title: `Revoke the invitation to ${email}?`,
        description: "The invitation link stops working. You can invite them again later.",
        action: "Revoke invitation",
      })
    },
  }
}

function useAddableSpaces() {
  const { joined, spaceName } = useSpaces()
  return { spaces: joined.filter((space) => space.kind === "shared" && space.canAddMember), spaceName }
}

type Admin = NonNullable<ReturnType<typeof useAdmin>>

function InviteDialog({ admin }: { admin: Admin }) {
  const add = useCreateMembership()
  const { spaces, spaceName } = useAddableSpaces()
  const selection = useInviteSpaces(spaces, generalSpace(spaces))
  const [open, setOpen] = useState(false)
  const [role, setRole] = useState<Role>("member")
  const [text, setText] = useState("")
  const addresses = text
    .split(emailSeparators)
    .flatMap((entry) => (angledEmail.exec(entry)?.[1] ?? entry).split(whitespace))
    .map((email) => email.toLowerCase())
  const emails = [...new Set(addresses.filter(Boolean))]
  const invite = useSubmission(async (form: HTMLFormElement) => {
    const fail = (message: string) => {
      form.querySelector("textarea")?.focus()
      return message
    }
    if (!emails.length) return fail("Add at least one email, like name@company.com.")
    const invalid = emails.filter((email) => !emailPattern.test(email))
    if (invalid.length) return fail(`Not a valid email: ${invalid.join(", ")}. Use the format name@company.com.`)
    const failures: string[] = []
    const retry: string[] = []
    for (const email of emails) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- invitations go one at a time so a failure names its email
      const result = await admin
        .invite(email, role)
        .catch((cause: unknown) => ({ error: { message: errorMessage(cause) } }))
      if (result.error !== null) {
        failures.push(`Couldn’t invite ${email}. ${result.error.message ?? "Check the address and try again."}`)
        retry.push(email)
        continue
      }
      for (const spaceId of selection.spaceIds) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- spaces go one at a time so a failure names its space
        await add({ spaceId, email }).catch((cause: unknown) => {
          failures.push(
            `Invited ${email}, but couldn’t add them to ${spaceName(spaceId)}: ${errorMessage(cause)}. Add them from that space’s Members page.`,
          )
        })
      }
    }
    await admin.refresh()
    setText(retry.join("\n"))
    if (failures.length) return fail(failures.join("\n"))
    toast.success(emails.length === 1 ? "Invitation sent" : `${emails.length} invitations sent`)
    selection.reset()
    setOpen(false)
    return
  })
  return (
    <MemberDialog add="Invite members" open={open} onOpenChange={setOpen} reset={invite.clear}>
      <FormDialogContent
        title="Invite members"
        description="Invitations are sent by email. Separate addresses with commas or new lines."
        submit={emails.length > 1 ? `Invite ${emails.length} people` : "Send invite"}
        pending={invite.pending}
        fields="scroll"
        cancel
        onSubmit={invite.onSubmit}
      >
        <TextareaField
          label="Emails"
          id="invite-emails"
          name="emails"
          required
          value={text}
          error={invite.error}
          onValueChange={setText}
          onKeyDown={Keyboard.submit((input) => input.form?.requestSubmit())}
          placeholder="name@company.com"
          className="min-h-20"
        />
        <Field>
          <FieldLabel>Role</FieldLabel>
          <Choice label="Invite role" options={admin.roles} value={role} onChange={setRole} className="w-full" />
        </Field>
        {spaces.length ? selection.field : null}
      </FormDialogContent>
    </MemberDialog>
  )
}

function RoleCell({ member, admin }: { member: Member; admin: Admin }) {
  const [ask, confirmation] = useConfirmation<Role>((role) => ({
    confirmation: {
      title: `Make ${member.name} ${withArticle[role]}?`,
      description:
        role === "owner"
          ? "Owners have full control of this organization, including every member’s role."
          : "They lose full control of this organization.",
      action: role === "owner" ? "Make owner" : "Change role",
      tone: "default",
    },
    onConfirm: () => admin.changeRole(member, role),
  }))
  return (
    <span data-slot="role-badge" data-role={member.role} className="contents">
      <Choice
        label={`Role for ${member.name}`}
        options={admin.roles}
        value={member.role}
        size="sm"
        className="-ml-2 gap-1 border-transparent bg-transparent px-2 text-muted-foreground hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground dark:bg-transparent dark:hover:bg-muted"
        onChange={(role) => {
          if (role === "owner" || member.role === "owner") ask(role)
          else void admin.changeRole(member, role)
        }}
      />
      {confirmation}
    </span>
  )
}

function useMemberships(userId: string) {
  const { client } = RouterContext.useRouterContext()
  return useQuery(Pages.all(["space-member", "by-user", userId], client["space-member"].list, { userId }))
}

function MemberSpaces(props: { userId: string; space: ReturnType<typeof useSpaces>["space"] }) {
  const memberships = useMemberships(props.userId)
  const names = (memberships.data ?? []).flatMap((member) => {
    const space = props.space(member.spaceId)
    return space?.kind === "shared" ? [space.name] : []
  })
  if (memberships.isPending) return null
  if (names.length === 0) return <span className="text-muted-foreground">—</span>
  return (
    <TruncatedText text={names.join(", ")} className="flex items-center gap-1.5 text-muted-foreground">
      <span className="truncate">{names.slice(0, 2).join(", ")}</span>
      {names.length > 2 ? <span className="shrink-0 text-xs text-muted-foreground">+{names.length - 2}</span> : null}
    </TruncatedText>
  )
}

function AddToSpacesDialog({ member, onClose }: { member: Member; onClose: () => void }) {
  const { spaces } = useAddableSpaces()
  const memberships = useMemberships(member.id)
  const joined = new Set(memberships.data?.map((row) => row.spaceId))
  const available = memberships.data ? spaces.filter((space) => !joined.has(space.id)) : []
  const batch = useAddMembers(available, (space) => ({ spaceId: space.id, userId: member.id }))
  const [error, setError] = useState("")
  const submit = async () => {
    setError("")
    const { failures, added } = await batch.save()
    if (added.length) toast.success(`Added ${member.name} to ${plural(added.length, "space")}`)
    if (!failures.length) return onClose()
    setError(failures.map(({ item, reason }) => `${item.name}: ${errorMessage(reason)}`).join("\n"))
  }
  return (
    <OpenForm
      onClose={onClose}
      title={`Add ${member.name} to spaces`}
      description="Pick from the shared spaces you are in."
      submit={batch.count > 1 ? `Add to ${batch.count} spaces` : "Add to space"}
      pending={batch.saving}
      disabled={!batch.count || memberships.isError}
      onSubmit={() => void submit()}
    >
      {memberships.isError ? <RetryLoad resource="memberships" query={memberships} /> : null}
      {memberships.isSuccess && available.length === 0 ? (
        <p className="text-sm text-muted-foreground">{member.name} is already in all of your spaces.</p>
      ) : null}
      {available.length > 0 ? (
        <FieldGroup>
          <SpacesField spaces={available} picked={batch.picked} onPick={batch.setPicked} disabled={batch.saving} />
          <FieldError className="whitespace-pre-wrap">{error}</FieldError>
        </FieldGroup>
      ) : null}
    </OpenForm>
  )
}

function MembersTab({ admin, ...table }: { rows: Member[]; admin: Admin | undefined; empty: ReactNode }) {
  const [adding, setAdding] = useState<Member>()
  const { space } = useSpaces()
  return (
    <>
      <MembersTable
        {...table}
        viewerId={useMe().user.id}
        paged
        column={{
          heading: "Role",
          cell: (member) =>
            admin?.canEdit(member) ? <RoleCell member={member} admin={admin} /> : <RoleBadge role={member.role} />,
        }}
        spaces={(row) => <MemberSpaces userId={row.id} space={space} />}
        items={(row) => [{ label: "Add to spaces…", icon: IconCube, onSelect: () => setAdding(row) }]}
        onRemove={admin?.remove}
      />
      {adding ? <AddToSpacesDialog key={adding.id} member={adding} onClose={() => setAdding(undefined)} /> : null}
    </>
  )
}

function OrganizationInviteLinksTable(props: { links: ReadonlyArray<OrganizationInviteLinkInfo>; empty: ReactNode }) {
  const invite = useInviteLink()
  const revoke = RouterContext.useAction((api) => api["organization-invite-link"].revoke)
  const actions = (link: OrganizationInviteLinkInfo) =>
    inviteMenu(
      "Link actions",
      { label: "Copy", icon: IconCopy, disabled: !invite.copy, onSelect: () => invite.copy?.(link.token) },
      () => revoke.mutateAsync({ id: link.id }, feedback("Link revoked", "Couldn’t revoke the link")),
      {
        title: "Revoke link?",
        description: "The link stops working. People who already joined stay.",
        action: "Revoke link",
      },
    )
  const muted = "text-muted-foreground tabular-nums"
  return (
    <ResourceTable
      paged
      rows={props.links}
      selection={{
        label: "invite links",
        name: (link) => `link ending in ${link.token.slice(-4)}`,
        copy: { "Copy links": (link) => invite.url(link.token) },
      }}
      empty={props.empty}
      columns={{
        Link: { className: "font-mono text-xs", cell: (link) => <>…/join/{link.token.slice(0, 10)}…</> },
        Spaces: {
          className: "max-w-56 text-muted-foreground",
          cell: (link) => (link.spaces.length ? <TruncatedText text={spaceNames(link).join(", ")} /> : "—"),
        },
        "Made by": { className: "text-muted-foreground", cell: (link) => link.createdBy.name },
        Used: { className: muted, cell: (link) => link.uses },
        Expires: { className: muted, cell: (link) => formatShortDate(link.expiresAt) },
        "": { width: "w-10", cell: actions },
      }}
    />
  )
}

function OrganizationInviteLinkDialog() {
  const invite = useInviteLink()
  const me = useMe()
  const [link, setLink] = useState<OrganizationInviteLinkInfo>()
  const shared = useSpaces()
    .spaces.filter((space) => space.kind === "shared")
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const spaces = shared.filter((space, index) => index === 0 || space.membershipId !== null)
  const selection = useInviteSpaces(spaces, spaces.at(0))
  const create = RouterContext.useAction((api) => api["organization-invite-link"].create)
  return (
    <MemberDialog
      reset={() => {
        setLink(undefined)
        selection.reset()
      }}
    >
      <DialogPanel
        title={link ? "Copy your link" : "Invite link"}
        description={
          link
            ? "Share it in a team channel. Anyone who opens it can join."
            : "Anyone with the link joins as a member, and joins the spaces you pick."
        }
      >
        {link ? (
          <CopyResult>
            <Copyable id="organization-invite-link" label="Link" value={invite.url(link.token)} />
            <FieldDescription>
              Joins {me.organization.name} · {spaceNames(link).join(", ")} · Expires {formatShortDate(link.expiresAt)}
            </FieldDescription>
          </CopyResult>
        ) : (
          <IssueForm
            action={create}
            choices={["1d", "7d", "30d"]}
            initial="7d"
            onSubmit={(expiresIn) => create.mutate({ spaceIds: selection.spaceIds, expiresIn }, { onSuccess: setLink })}
            submit="Create link"
            hint="After it expires, the link stops working."
          >
            {selection.field}
          </IssueForm>
        )}
      </DialogPanel>
    </MemberDialog>
  )
}

export function MembersSettingsPage() {
  const tab = route.useSearch({ select: (search) => search.tab ?? "members" })
  const navigate = route.useNavigate()
  const me = useMe()
  const { members, member, pending: invitations } = useMemberDirectory()
  const admin = useAdmin(me, member(me.user.id)?.role)
  const links =
    RouterContext.useRead((api) => api["organization-invite-link"].list, undefined, { enabled: Boolean(admin) }).data
      ?.items ?? []
  const search = useMemberSearch(tab)
  const invite = admin ? <InviteDialog admin={admin} /> : null
  return (
    <Page
      {...settingsPages.members}
      tabs={
        <ViewTabs
          value={tab}
          onChange={(tab) => void navigate({ search: { tab } })}
          items={{
            members: ["Members", members.length],
            invitations: ["Invitations", invitations.length],
            ...(admin && { links: ["Invite links", links.length] as const }),
          }}
        />
      }
      actions={
        <>
          {search.tools}
          {tab === "links" ? <OrganizationInviteLinkDialog /> : invite}
        </>
      }
    >
      {tab === "members" ? (
        <MembersTab rows={members.filter(search.matches)} admin={admin} empty={search.empty} />
      ) : null}
      {tab === "invitations" ? (
        <ResourceTable
          paged
          rows={invitations.filter(search.matches)}
          selection={{
            label: "invitations",
            name: (invite) => invite.email,
            copy: { "Copy email addresses": (invite) => invite.email },
          }}
          empty={search.filtered || search.query.trim() ? search.empty : "No pending invitations"}
          columns={{
            Email: (invite) => invite.email,
            Role: { className: "text-muted-foreground", cell: (invite) => <RoleBadge role={roleOf(invite)} /> },
            Sent: { className: "text-muted-foreground tabular-nums", cell: (invite) => formatDate(invite.createdAt) },
            "": { width: "w-10", cell: (invite) => admin?.actions(invite) },
          }}
        />
      ) : null}
      {tab === "links" ? (
        <OrganizationInviteLinksTable
          links={links.filter((link) => Search.matches(search.query, link.createdBy.name, ...spaceNames(link)))}
          empty={Search.empty(search.query, "No invite links yet")}
        />
      ) : null}
    </Page>
  )
}
