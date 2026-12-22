import { IconBuilding, IconChevronDown, IconCube, IconLinkOff, IconTrash } from "@tabler/icons-react"
import { Apps, type AppProfileInfo } from "@ren/client"
import { Button } from "@ren/ui/button"
import {
  Dropdown,
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@ren/ui/dropdown-menu"
import { ConfirmButton, useConfirmation } from "./confirm-dialog.js"
import { RowMenu, type RowMenuItem } from "./row-menu.js"
import { useAccountAccess } from "./space-removal.js"
import { canRemoveFromSpace, lastSpaceWarning, reachedSpaces } from "../lib/apps.js"
import { feedback } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"
import { useAppProfiles } from "../lib/use-app-profiles.js"
import { useSpaces } from "../lib/use-spaces.js"

type Account = { profile: AppProfileInfo; app: Pick<Apps.CatalogApp, "mcps"> }
type Accounts = { accounts: readonly AppProfileInfo[] }

function useDeleteAccount({ profile, app, onDeleted, accounts }: Account & Accounts & { onDeleted?: () => void }) {
  const remove = RouterContext.useAction((api) => api["app-profile-reach"]["app-profile"].delete)
  const others = accounts.filter((each) => each.id !== profile.id && each.kind === "shared")
  const spaces = profile.kind === "shared" && !profile.allSpaces ? profile.spaces : []
  const unready = spaces.flatMap((space) => {
    const remaining = others.filter((each) => Apps.listsSpace(each, space.id))
    return Apps.statusOf(app, remaining) === "missing" ? [space.name] : []
  })
  const warning = unready.length ? `${Apps.listNames(unready)} will show Not connected. ` : ""
  const result = feedback(`${profile.name} deleted`, `Couldn’t delete ${profile.name}`, onDeleted)
  return {
    confirmation: {
      title: `Delete ${profile.name}?`,
      description: `${warning}You can’t undo this.`,
      action: "Delete",
      working: "Deleting…",
    },
    onConfirm: () => remove.mutateAsync({ id: profile.id }, result),
  }
}

export function AccountRowMenu(props: Account & Accounts & { from?: Apps.From | undefined }) {
  const { profile, from } = props
  const { remove } = useAccountAccess(profile.id, `Couldn’t remove ${profile.name}`)
  const deletion = useDeleteAccount(props)
  const items: RowMenuItem[] = []
  if (from && canRemoveFromSpace(profile, from.spaceId)) {
    const others = reachedSpaces(profile).filter((name) => name !== from.name)
    items.push({
      label: `Remove from ${from.name}`,
      icon: IconLinkOff,
      destructive: false,
      confirm: {
        title: `Remove ${profile.name} from ${from.name}?`,
        description: others.length ? `It stays in ${Apps.listNames(others)}.` : lastSpaceWarning(profile),
        action: "Remove",
        tone: "default",
      },
      onSelect: () => remove(from.spaceId, from.name),
    })
  }
  items.push({ label: "Delete", icon: IconTrash, onSelect: deletion.onConfirm, confirm: deletion.confirmation })
  const label = `${profile.name} actions`
  return <RowMenu label={label} items={items} className="relative z-10 -my-1 flex text-muted-foreground" />
}

export function DeleteAccount(props: Account & { onDeleted: () => void }) {
  const accounts = useAppProfiles([props.profile.appId]).of(props.profile.appId)
  const deletion = useDeleteAccount({ ...props, accounts })
  return (
    <ConfirmButton {...deletion} variant="ghost" className="h-10 w-full text-muted-foreground hover:text-destructive">
      Delete account
    </ConfirmButton>
  )
}

export function useAccountSpaces(profile: AppProfileInfo) {
  const spaces = useSpaces().joined
  const listed = new Set(profile.spaces.map((space) => space.id))
  return { spaces, listed, shared: profile.kind === "shared" && profile.canAccess }
}

export function AccountAccess({ profile }: { profile: AppProfileInfo }) {
  const { spaces, listed, shared } = useAccountSpaces(profile)
  const { id, name, allSpaces } = profile
  const { remove, change } = useAccountAccess(id, "Couldn’t change the spaces")
  const [ask, dialog] = useConfirmation<(typeof spaces)[number]>((space) => ({
    confirmation: {
      title: `Remove ${name} from its last space?`,
      description: lastSpaceWarning(profile),
      action: "Remove from space",
    },
    onConfirm: () => remove(space.id, space.name),
  }))
  if (!shared) return null
  const trigger = (
    <Button variant="outline" size="sm" aria-label={`Spaces that use ${name}`}>
      Spaces
      <IconChevronDown className="text-muted-foreground" />
    </Button>
  )
  const option = (space?: (typeof spaces)[number]) => {
    const onCheckedChange = (checked: boolean) => {
      if (!space) return void change({ allSpaces: checked })
      if (checked) return void change({ add: [space.id] })
      if (!allSpaces && listed.size === 1) return ask(space)
      void remove(space.id, space.name).catch(() => undefined)
    }
    const Icon = space ? IconCube : IconBuilding
    const checked = space ? allSpaces || listed.has(space.id) : allSpaces
    const control = { checked, onCheckedChange, disabled: space && allSpaces }
    return (
      <DropdownMenuCheckboxItem key={space?.id} {...control}>
        <Icon />
        {space?.name ?? "Every space"}
      </DropdownMenuCheckboxItem>
    )
  }
  return (
    <>
      <Dropdown trigger={trigger} align="end" className="w-48">
        {profile.canShareEverySpace ? (
          <>
            {option()}
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuGroup>
          <DropdownMenuLabel>Spaces</DropdownMenuLabel>
          {spaces.map(option)}
        </DropdownMenuGroup>
      </Dropdown>
      {dialog}
    </>
  )
}
