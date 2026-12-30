import { ApiError, type DeviceInfo, type DeviceUpdateInput, type SpaceInfo } from "@ren/client"
import { Seed } from "@ren/client/react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { IconArrowLeft } from "@tabler/icons-react"
import { Button, buttonVariants } from "@ren/ui/button"
import { Switch } from "@ren/ui/switch"
import { toast } from "@ren/ui/sonner"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { EditableText } from "../../components/editable-text.js"
import { EmptyState } from "../../components/empty-state.js"
import { Page, PageSkeleton, Row, Rows, Section } from "../../components/page.js"
import { errorMessage } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { deviceStatus } from "./device-status.js"
import { useRemoveDevice } from "./remove-device.js"
import { SignedInSites } from "./signed-in-sites.js"
import { switches, systemName } from "./system.js"

const route = getRouteApi("/_authed/_shell/settings/machines/$deviceId/")

const back = (
  <Link
    to="/settings/machines"
    className={buttonVariants({
      variant: "ghost",
      size: "sm",
      className: "px-0 text-muted-foreground has-[>svg]:px-0",
    })}
  >
    <IconArrowLeft />
    Back to machines
  </Link>
)

function AllowDialog(props: {
  device: DeviceInfo
  space: SpaceInfo
  onAllow: () => void
  onOpenChange: (open: boolean) => void
}) {
  const people = plural(props.space.memberCount, "person", "people")
  return (
    <Dialog open onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{`Allow ${props.space.name} on ${props.device.name}?`}</DialogTitle>
          <DialogDescription>{people} can then run commands on this computer, as you.</DialogDescription>
        </DialogHeader>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
          <li>They can use your files, and your GitHub and Claude logins.</li>
          <SignedInSites space={props.space.name} browsers={props.device.browsers} />
          <li>
            Commands can read your passwords and keys, and everyone in {props.space.name} can see what they print.
          </li>
          <li>People who join {props.space.name} later can do the same.</li>
        </ul>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
          <Button onClick={props.onAllow}>Allow {props.space.name}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SpacesSection(props: {
  device: DeviceInfo
  onSave: (spaceIds: ReadonlyArray<string>) => void
  saving: boolean
}) {
  const joined = useSpaces().joined
  const [asking, setAsking] = useState<SpaceInfo>()
  const allowed = props.device.spaceIds
  const allow = (space: SpaceInfo) => props.onSave([...allowed, space.id])
  const spaces = [
    ...joined.filter((space) => space.kind === "private"),
    ...joined.filter((space) => space.kind !== "private"),
  ]
  return (
    <Section title="Spaces that can use it" description="People in these spaces can run commands on this device.">
      <Rows>
        {spaces.map((space) => (
          <Row
            key={space.id}
            title={space.name}
            description={space.kind === "private" ? "Only you" : plural(space.memberCount, "person", "people")}
          >
            <Switch
              aria-label={space.name}
              checked={allowed.includes(space.id)}
              disabled={props.saving}
              onCheckedChange={(checked) => {
                if (!checked) props.onSave(allowed.filter((id) => id !== space.id))
                else if (space.kind === "private") allow(space)
                else setAsking(space)
              }}
            />
          </Row>
        ))}
      </Rows>
      {asking ? (
        <AllowDialog
          device={props.device}
          space={asking}
          onOpenChange={() => setAsking(undefined)}
          onAllow={() => {
            allow(asking)
            setAsking(undefined)
          }}
        />
      ) : null}
    </Section>
  )
}

function OwnDevice(props: { device: DeviceInfo }) {
  const { api } = RouterContext.useRouterContext()
  const navigate = useNavigate()
  const update = useMutation(api.device.update.mutationOptions())
  const removal = useRemoveDevice()
  const [removing, setRemoving] = useState(false)
  const device = props.device
  const removed = removal(device)
  const save = (change: Omit<DeviceUpdateInput, "id">) =>
    update.mutateAsync(
      { id: device.id, ...change },
      { onError: (failure) => toast.error("Couldn’t save the device", { description: errorMessage(failure) }) },
    )
  return (
    <Page
      title={device.name}
      description={`${systemName[device.os]} · ${deviceStatus(device).since} · Connected by you`}
      back={back}
    >
      <Rows>
        {[
          <Row key="name" title="Name" description="How chats and people in your spaces see it.">
            <EditableText value={device.name} label="device name" required onCommit={(name) => save({ name })} />
          </Row>,
        ]}
      </Rows>
      <SpacesSection device={device} saving={update.isPending} onSave={(spaceIds) => void save({ spaceIds })} />
      <Section title="Chats on this device">
        <Rows>
          {switches.map((each) => (
            <Row key={each.key} title={each.title} description={each.description}>
              <Switch
                aria-label={each.title}
                checked={device[each.key]}
                disabled={update.isPending}
                onCheckedChange={(checked) => void save({ [each.key]: checked })}
              />
            </Row>
          ))}
        </Rows>
      </Section>
      <Section title="Remove">
        <Rows>
          {[
            <Row
              key="remove"
              title={`Remove ${device.name}`}
              description="Chats that use it stop and ask for another device."
            >
              <Button variant="outline" size="sm" onClick={() => setRemoving(true)}>
                Remove
              </Button>
            </Row>,
          ]}
        </Rows>
      </Section>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        confirmation={removed.confirmation}
        onConfirm={() => removed.remove().then(() => navigate({ to: "/settings/machines" }))}
      />
    </Page>
  )
}

export function DevicePage() {
  const { api, queryClient } = RouterContext.useRouterContext()
  const deviceId = route.useParams().deviceId
  const me = useMe().user.id
  const found = useQuery({
    ...api.device.get.queryOptions({ idOrSlug: deviceId }),
    ...Seed.fromList<DeviceInfo>(queryClient, [api.device.list.queryKey()], deviceId),
    refetchInterval: 10_000,
    throwOnError: (error, query) => query.state.data === undefined && ApiError.status(error) !== 404,
  })
  if (found.isPending) return <PageSkeleton title="Device" />
  if (found.data?.ownerUserId === me) return <OwnDevice device={found.data} />
  return (
    <Page title={found.data?.name ?? "Device not found"} back={back}>
      <EmptyState>
        {found.data
          ? `Only ${found.data.ownerName} can change this device.`
          : "It was removed, or it belongs to another person."}
      </EmptyState>
    </Page>
  )
}
