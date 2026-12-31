import type { DeviceInfo } from "@ren/client"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconCopy, IconPlus, IconTrash } from "@tabler/icons-react"
import { Button, buttonVariants } from "@ren/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@ren/ui/dialog"
import { PageActions, Row, Rows, Section } from "../../components/page.js"
import { RowMenu } from "../../components/row-menu.js"
import { StatusBadge } from "../../components/status-badge.js"
import { canAdministerOptions } from "../../lib/auth.js"
import { plural } from "../../lib/format.js"
import { pickerPageSize } from "../../lib/pagination.js"
import { RouterContext } from "../../lib/router-context.js"
import { useCopy } from "../../lib/use-copy.js"
import { useMe } from "../../lib/use-me.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { deviceStatus } from "./device-status.js"
import { useRemoveDevice } from "./remove-device.js"
import { command } from "./system.js"

const refreshEvery = 10_000

function ConnectCommand() {
  const copy = useCopy()
  return (
    <div className="flex w-fit items-center gap-1 rounded-lg border bg-card py-0.5 pr-0.5 pl-3">
      <code className="font-mono text-xs">{command}</code>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Copy command"
        onClick={() => copy?.(command, "Command copied")}
      >
        <IconCopy />
      </Button>
    </div>
  )
}

function ConnectDialog() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>
        <IconPlus data-icon="inline-start" />
        Connect a device
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect a device</DialogTitle>
          <DialogDescription>Run this in a terminal on a computer to connect it.</DialogDescription>
        </DialogHeader>
        <ConnectCommand />
      </DialogContent>
    </Dialog>
  )
}

function OwnDevices(props: { devices: ReadonlyArray<DeviceInfo> }) {
  const spaceName = useSpaces().spaceName
  const removal = useRemoveDevice()
  return (
    <Rows>
      {props.devices.map((device) => {
        const status = deviceStatus(device)
        const removing = removal(device)
        return (
          <Row
            key={device.id}
            title={device.name}
            badge={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
            description={[
              device.spaceIds.map(spaceName).join(", ") || "No space",
              device.isOnline ? plural(device.chats, "chat") : status.since,
            ].join(" · ")}
          >
            <Link
              to="/settings/machines/$deviceId"
              params={{ deviceId: device.id }}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Open
            </Link>
            <RowMenu
              label={`Actions for ${device.name}`}
              items={[{ label: "Remove", icon: IconTrash, onSelect: removing.remove, confirm: removing.confirmation }]}
            />
          </Row>
        )
      })}
    </Rows>
  )
}

function SharedDevices(props: { devices: ReadonlyArray<DeviceInfo> }) {
  const removal = useRemoveDevice()
  return (
    <Section title="Shared with you" description="Only its owner can change a device. As an admin, you can remove it.">
      <Rows>
        {props.devices.map((device) => {
          const status = deviceStatus(device)
          const removing = removal(device)
          return (
            <Row
              key={device.id}
              title={device.name}
              badge={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
              description={device.ownerName}
            >
              <RowMenu
                label={`Actions for ${device.name}`}
                items={[
                  { label: "Remove", icon: IconTrash, onSelect: removing.remove, confirm: removing.confirmation },
                ]}
              />
            </Row>
          )
        })}
      </Rows>
    </Section>
  )
}

export function DeviceSections() {
  const { api, auth } = RouterContext.useRouterContext()
  const me = useMe().user.id
  const admin = useQuery(canAdministerOptions(auth)).data === true
  const page = { page: 1, pageSize: pickerPageSize }
  // oxlint-disable-next-line ren/no-comments -- A list of their own: behind many devices of other people, the one that a person just connected would be on a later page.
  const listed = useQuery({
    ...api.device.list.queryOptions({ ...page, owned: true }),
    refetchInterval: refreshEvery,
  }).data
  const visible = useQuery({
    ...api.device.list.queryOptions(page),
    refetchInterval: refreshEvery,
    enabled: admin,
  }).data
  if (!listed) return null
  const own = listed.items
  const shared = visible?.items.filter((device) => device.ownerUserId !== me) ?? []
  return (
    <>
      {listed.canConnect && own.length > 0 ? (
        <PageActions>
          <ConnectDialog />
        </PageActions>
      ) : null}
      {own.length > 0 ? (
        <Section title="Your devices" description="No limit on how many chats can use a device.">
          <OwnDevices devices={own} />
        </Section>
      ) : null}
      {own.length === 0 && listed.canConnect ? (
        <Section title="Your devices" description="Run this in a terminal on a computer to connect it.">
          <ConnectCommand />
        </Section>
      ) : null}
      {admin && shared.length > 0 ? <SharedDevices devices={shared} /> : null}
    </>
  )
}
