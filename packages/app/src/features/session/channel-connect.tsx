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

const statusOf = (
  info: { readonly title: string; readonly plural: string },
  state: { readonly failed: boolean; readonly installed: boolean; readonly linked: ReadonlyArray<string> },
) => {
  if (state.failed) return `Couldn’t check ${info.title}. Reload the chat to try again.`
  if (!state.installed) return "Not connected"
  if (state.linked.length) return `Linked: ${state.linked.join(", ")}`
  return `Connected. Choose the ${info.plural} to link.`
}

function ChannelTriggerList(props: { request: ChannelConnect.Request }) {
  const api = RouterContext.useRouterContext().api
  const offered = useQuery(api["channel-connect"]["channel-provider"].list.queryOptions())
  const provider = offered.data?.items.find((each) => each.id === props.request.provider)
  const known = new Map((provider?.triggers ?? []).map((each) => [each.id, each]))
  if (!props.request.triggers.length) return null
  return (
    <ul className="flex basis-full flex-col gap-1.5 border-t pt-3 text-sm">
      {props.request.triggers.map((trigger) => {
        const found = known.get(trigger.id)
        const prompt = trigger.prompt ?? found?.defaultPrompt
        return (
          <li key={trigger.id} className="flex flex-col">
            <span className="font-medium">Runs on: {found?.title ?? trigger.id}</span>
            {prompt ? <span className="text-pretty whitespace-pre-line text-muted-foreground">{prompt}</span> : null}
          </li>
        )
      })}
    </ul>
  )
}

function ChannelCardAction(props: {
  provider: ChannelConnect.Request["provider"]
  installed: number | undefined
  label: string
  variant: "default" | "secondary"
  onConnected: () => void
  onChoose: () => void
}) {
  if (props.installed === 0) return <ConnectButton provider={props.provider} onConnected={props.onConnected} />
  if (!props.installed) return null
  return (
    <Button size="sm" variant={props.variant} className="shrink-0" onClick={props.onChoose}>
      {props.label}
    </Button>
  )
}

export function ChannelConnectCard(props: {
  request: ChannelConnect.Request
  onConnected?: ((name: string) => void) | undefined
}) {
  const api = RouterContext.useRouterContext().api
  const request = props.request
  const info = Channels.byId[request.provider]
  const installs = useQuery(Channels.installsOptions(api))
  const mappings = useQuery(
    api["channel-mapping"].list.queryOptions({ page: 1, pageSize: 100, spaceId: request.spaceId }),
  )
  const create = useMutation(api["channel-mapping"].create.mutationOptions())
  const [picking, setPicking] = useState(false)
  const install = installs.data?.items.filter((each) => each.provider === request.provider)
  const linked = (mappings.data?.items ?? []).filter(
    (mapping) => mapping.provider === request.provider && (!request.agentId || mapping.agent?.id === request.agentId),
  )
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
      <div className="flex w-full max-w-lg flex-wrap items-center gap-3 rounded-xl border bg-card p-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
          <ChannelMark provider={request.provider} className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{info.title}</span>
          <span className="truncate text-sm text-muted-foreground">
            {installs.isPending
              ? "Loading…"
              : statusOf(info, {
                  failed: installs.isError,
                  installed: Boolean(install?.length),
                  linked: linked.map((mapping) => Channels.label(mapping.provider, mapping.placeName)),
                })}
          </span>
        </div>
        <ChannelCardAction
          provider={request.provider}
          installed={install?.length}
          label={linked.length ? "Change" : `Choose ${info.plural}`}
          variant={linked.length ? "secondary" : "default"}
          onConnected={() => void installs.refetch()}
          onChoose={() => {
            create.reset()
            setPicking(true)
          }}
        />
        <ChannelTriggerList request={request} />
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
