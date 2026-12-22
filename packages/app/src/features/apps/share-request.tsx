import type { ReactNode } from "react"
import { Apps, type AppProfileInfo, type SpaceInfo } from "@ren/client"
import { IconArrowRight, IconCheck, IconCopy, IconCube, IconLock } from "@tabler/icons-react"
import { DialogContent, DialogDescription, DialogTitle, OpenDialog } from "@ren/ui/dialog"
import { cn } from "cn"
import { ActionButton } from "../../components/action-form.js"
import { AppIcon } from "../../components/app-icon.js"
import { accountAudience, fromSpace, ProfileClose, useCopyRequest } from "../../components/profile-dialog.js"
import { SpacePills } from "../../components/app-list.js"
import type { CatalogApp } from "../../lib/apps.js"
import { feedback } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { useAppProfiles, useProfileAccess } from "../../lib/use-app-profiles.js"
import { useMe } from "../../lib/use-me.js"
import { useMembers } from "../../lib/use-members.js"
import { useSpaces } from "../../lib/use-spaces.js"
const reaches = (profile: AppProfileInfo, space: SpaceInfo) =>
  profile.kind === "private"
    ? space.kind === "private" && space.ownerUserId === profile.userId
    : Apps.listsSpace(profile, space.id)

const shapeOf = (space: SpaceInfo, me: string) => {
  if (space.kind === "private") return space.ownerUserId === me ? "ownPrivate" : "otherPrivate"
  return space.membershipId === null ? "shared" : "joined"
}

const canAdd = (profile: AppProfileInfo, space: SpaceInfo, me: string) =>
  profile.kind === "private"
    ? profile.userId === me && space.kind !== "private"
    : profile.canAccess && profile.canAdd.includes(shapeOf(space, me))

const linkIcons = { add: IconArrowRight, locked: IconLock, done: IconCheck } as const

type DialogProps = { app: CatalogApp; onClose: () => void }
type Request = DialogProps & { profile: AppProfileInfo; space: SpaceInfo; audience: string }
type Target = (DialogProps & { state?: never }) | (Request & { state: keyof typeof linkIcons })

const tile = (caption: string, icon: ReactNode) => (
  <figure className="flex min-w-0 flex-col items-start gap-(--ui-space-sm)">
    {icon}
    <figcaption className="w-full truncate text-start ui-caption">{caption}</figcaption>
  </figure>
)

function Graphic(props: Target) {
  const logo = (
    <AppIcon {...props.app} className="size-16 self-start rounded-2xl text-2xl shadow-sm ring-1 ring-foreground/10" />
  )
  if (!props.state) return logo
  const LinkIcon = linkIcons[props.state]
  const SpaceIcon = props.space.kind === "private" ? IconLock : IconCube
  const locked = props.state === "locked"
  const line = <span className={cn("flex-1 border-t border-(--ui-line-menu)", locked && "border-dashed")} />
  const circle =
    "grid size-(--ui-ctl-sm) shrink-0 place-items-center rounded-full border border-(--ui-line-menu) bg-(--ui-card) text-muted-foreground"
  const space =
    "grid size-(--ui-space-6xl) place-items-center rounded-(--ui-r-card) bg-muted text-muted-foreground shadow-sm ring-1 ring-foreground/10"
  return (
    <div data-part="link" className="flex items-start gap-(--ui-space-xs) self-start">
      {tile(props.profile.name, logo)}
      <div aria-hidden className="flex h-(--ui-space-6xl) w-[calc(2*var(--ui-ctl))] items-center">
        {line}
        <span className={cn(circle, props.state === "done" && "text-chart-2")}>
          <LinkIcon className="size-3.5" />
        </span>
        {line}
      </div>
      {tile(
        props.space.name,
        <span className={cn(space, locked && "opacity-60")}>
          <SpaceIcon className="size-(--ui-icon-lg)" />
        </span>,
      )}
    </div>
  )
}

function Frame(
  props: Target & {
    title: string
    description?: ReactNode
    children?: ReactNode
    action?: string
    onAction?: (() => void) | undefined
    pending?: boolean
  },
) {
  return (
    <OpenDialog pending={props.pending} onClose={props.onClose}>
      <DialogContent showCloseButton={false} data-dialog="share-request" flush className="gap-0">
        <div
          data-part="hero"
          className="flex flex-col items-stretch gap-(--ui-space-2xl) p-(--ui-space-3xl) text-start"
        >
          <Graphic {...props} />
          <div className="flex flex-col gap-(--ui-space-2xs)">
            <DialogTitle>{props.title}</DialogTitle>
            {props.description ? <DialogDescription>{props.description}</DialogDescription> : null}
          </div>
          {props.children}
        </div>
        {props.onAction ? (
          <div className="flex justify-end gap-(--ui-gutter) p-(--ui-space-3xl) pt-(--ui-space-xs)">
            <ActionButton pending={props.pending ?? false} onClick={props.onAction}>
              {props.state === "locked" ? <IconCopy data-icon="inline-start" /> : null}
              {props.action}
            </ActionButton>
          </div>
        ) : null}
        <ProfileClose disabled={props.pending} />
      </DialogContent>
    </OpenDialog>
  )
}

function AddRequest(props: Request) {
  const { profile, space } = props
  const sharing = useProfileAccess(space.id)
  const result = feedback(
    `${profile.name} is now in ${space.name}`,
    `Couldn’t add ${profile.name} to ${space.name}`,
    props.onClose,
  )
  return (
    <Frame
      {...props}
      state="add"
      title={`Add “${profile.name}” to ${space.name}?`}
      description={profile.kind === "private" ? "It stops being only yours." : undefined}
      action={`Add to ${space.name}`}
      onAction={() => void sharing.add(profile).then(result.onSuccess, result.onError)}
      pending={sharing.pending}
    >
      <dl className="grid w-full grid-cols-[auto_1fr] gap-x-6 gap-y-3 rounded-xl border bg-card px-4 py-3 text-left text-sm">
        <dt className="text-muted-foreground">Spaces</dt>
        <dd className="flex min-w-0 flex-wrap gap-1">
          <SpacePills profile={profile} adding={space.name} />
        </dd>
        <dt className="text-muted-foreground">Who can use</dt>
        <dd className="min-w-0">
          {props.audience}
          {space.kind === "private" ? null : ` · ${plural(space.memberCount, "person", "people")}`}
        </dd>
      </dl>
    </Frame>
  )
}

function LockedRequest(props: Request) {
  const { profile, space } = props
  const member = useMembers().member
  const owner = profile.kind === "private" ? (member(profile.userId)?.name ?? "Its owner") : "An admin"
  const copy = useCopyRequest(props.app, profile, space, owner, "request")
  return (
    <Frame
      {...props}
      state="locked"
      title={`${owner} needs to add this account`}
      description={
        profile.kind === "private"
          ? `“${profile.name}” is ${owner}’s private account. Only ${owner} can add it to ${space.name}.`
          : `Only an admin can add “${profile.name}” to ${space.name}.`
      }
      action={`Copy request for ${owner}`}
      onAction={copy}
    />
  )
}

export function ShareRequest(
  props: DialogProps & {
    account: string
    space: string
    onChat: (spaceId: string) => void
  },
) {
  const me = useMe().user.id
  const spaces = useSpaces().spaces
  const listed = useAppProfiles([props.app.id])
  if (listed.pending) return null
  const matches = (key: string) => (each: { slug: string; id: string }) => each.slug === key || each.id === key
  const profile = listed.of(props.app.id).find(matches(props.account))
  const space = spaces.find(matches(props.space))
  if (!profile || !space)
    return (
      <Frame
        {...props}
        title="This link no longer works"
        description="The account or the space was deleted, or you can’t see it."
      />
    )
  const audience = accountAudience(fromSpace(space))
  const request = { ...props, profile, space, audience }
  if (!reaches(profile, space)) {
    const Prompt = canAdd(profile, space, me) ? AddRequest : LockedRequest
    return <Prompt {...request} />
  }
  const chat = () => {
    props.onChat(space.id)
    props.onClose()
  }
  return (
    <Frame
      {...request}
      state="done"
      title={`“${profile.name}” is in ${space.name}`}
      description={`${audience} can use it.`}
      action={`Chat in ${space.name}`}
      onAction={chat}
    />
  )
}
