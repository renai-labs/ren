import { useState } from "react"
import type { ChannelMappingCreateInput } from "@ren/client"
import type { ChannelConnect } from "@ren/chat/channel-connect"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Button } from "@ren/ui/button"
import { AddChannelsDialog } from "../../components/add-channels-dialog.js"
import { ConnectButton } from "../../components/channel-connect-button.js"
import { ChannelMark } from "../../components/channel-mark.js"
import { Channels } from "../../lib/channels.js"
import { RouterContext } from "../../lib/router-context.js"

export function ChannelConnectCard(props: {
  request: ChannelConnect.Request
  onConnected?: ((name: string) => void) | undefined
}) {
  const { api } = RouterContext.useRouterContext()
  const request = props.request
  const info = Channels.byId[request.provider]
  const installs = useQuery(Channels.installsOptions(api))
  const mappings = useQuery(api["channel-mapping"].list.queryOptions({ ...Channels.all, spaceId: request.spaceId }))
  const create = useMutation(api["channel-mapping"].create.mutationOptions())
  const [picking, setPicking] = useState(false)
  const install = installs.data?.items.filter((each) => each.provider === request.provider)
  const linked = (mappings.data?.items ?? []).filter(
    (mapping) => mapping.provider === request.provider && (!request.agentId || mapping.agent?.id === request.agentId),
  )
  const status = () => {
    if (!install?.length) return "Not connected"
    if (linked.length)
      return `Linked: ${linked.map((mapping) => Channels.label(mapping.provider, mapping.placeName)).join(", ")}`
    return `Connected. Choose the ${info.plural} to link.`
  }
  const add = (picked: ReadonlyArray<ChannelMappingCreateInput>) =>
    Promise.all(
      picked.map((input) =>
        create.mutateAsync({
          ...input,
          spaceId: request.spaceId,
          ...(request.agentId && { agentId: request.agentId }),
          triggers: [...request.triggers],
        }),
      ),
    ).then((added) => {
      setPicking(false)
      props.onConnected?.(added.map((mapping) => Channels.label(mapping.provider, mapping.placeName)).join(", "))
    })
  return (
    <>
      <div className="flex w-full max-w-lg items-center gap-3 rounded-xl border bg-card p-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
          <ChannelMark provider={request.provider} className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{info.title}</span>
          <span className="truncate text-sm text-muted-foreground">{installs.isPending ? "Loading…" : status()}</span>
        </div>
        {install?.length === 0 ? (
          <ConnectButton provider={request.provider} onConnected={() => void installs.refetch()} />
        ) : null}
        {install?.length ? (
          <Button
            size="sm"
            variant={linked.length ? "secondary" : "default"}
            className="shrink-0"
            onClick={() => {
              create.reset()
              setPicking(true)
            }}
          >
            {linked.length ? "Change" : `Choose ${info.plural}`}
          </Button>
        ) : null}
      </div>
      {picking && install ? (
        <AddChannelsDialog
          spaceId={request.spaceId}
          installs={install}
          saving={create.isPending}
          error={create.error}
          onAdd={add}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  )
}
