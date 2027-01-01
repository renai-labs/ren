import { useState } from "react"
import type {
  MachineProviderInfo,
  MachineTemplateInfo,
  SessionHandChoice,
  SessionHandOffer,
  SpaceInfo,
} from "@ren/client"
import { Button, buttonVariants } from "@ren/ui/button"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { Row, Rows, Section } from "../../components/page.js"
import { StatusBadge, type StatusTone } from "../../components/status-badge.js"
import { Choice } from "../../components/settings-shared.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { Machines } from "../../lib/machines.js"
import { Offers } from "../../lib/offers.js"
import { useCanAdminister } from "../../lib/use-organization.js"
import { useOffers } from "../../lib/use-offers.js"
import { BrainChangeNotice, ChangeBrainDialog } from "./brain-change.js"

type Save = (change: {
  brainScope?: SpaceInfo["brainScope"]
  brain?: Pick<SpaceInfo["brain"], "provider" | "machineTemplateId">
  hand?: SessionHandChoice
}) => Promise<unknown>

const standardMachine = "standard"

const numberIn = (config: MachineTemplateInfo["config"], key: string) => {
  if (typeof config !== "object" || config === null || Array.isArray(config)) return
  const value = config[key]
  return typeof value === "number" ? value : undefined
}

// oxlint-disable-next-line ren/no-comments -- One line per machine: its size when its provider sets one, and its network.
const summaryOf = (machine: MachineTemplateInfo | undefined) => {
  if (!machine) return "Ren’s standard size, any host."
  const cpus = numberIn(machine.config, "cpuCount")
  const memory = numberIn(machine.config, "memoryMiB")
  return [
    ...(cpus ? [`${cpus} vCPU`] : []),
    ...(memory ? [`${memory / 1024} GB`] : []),
    machine.networking.type === "limited" ? "only listed hosts" : "any host",
  ].join(" · ")
}

const useMachines = (selected: string | null) => {
  const { api, client } = RouterContext.useRouterContext()
  const machines = useQuery(Machines.options(client))
  const current = useQuery({
    ...api["machine-template"].get.queryOptions({ idOrSlug: selected ?? "" }),
    enabled: Boolean(selected),
  })
  return [
    ...(machines.data ?? []),
    ...(current.data && !machines.data?.some((each) => each.id === current.data.id) ? [current.data] : []),
  ].filter((each) => Boolean(each.image) || each.buildStatus === "ready")
}

function BrainSection(props: { space: SpaceInfo; save: Save }) {
  const { api } = RouterContext.useRouterContext()
  const providers = useQuery(api.machineProvider.brains.queryOptions())
  const space = props.space
  const brain = space.brain
  const all = useMachines(brain.machineTemplateId)
  const machines = all.filter((each) => each.provider === brain.provider)
  const [to, setTo] = useState<MachineProviderInfo>()
  const canChange = space.canUpdate && !space.compute.brainChange
  const current = providers.data?.find((each) => each.id === brain.provider)
  const isAlwaysPerChat = current?.brain === "NeedsHand"
  const titleOf = (provider: string | null) => providers.data?.find((each) => each.id === provider)?.title ?? "Ren"
  return (
    <Section title="Brain" description="Where the agent runs.">
      <BrainChangeNotice space={space} titleOf={titleOf} />
      <Rows>
        {[
          <Row
            key="scope"
            title="Brain scope"
            description={
              isAlwaysPerChat
                ? `${current.title} runs one brain for each chat.`
                : "Applies to new chats only. Existing chats keep their brain."
            }
          >
            <Choice
              label="Brain scope"
              options={[
                { value: "space", label: "Per space" },
                { value: "session", label: "Per chat" },
              ]}
              value={isAlwaysPerChat ? "session" : space.brainScope}
              disabled={!space.canUpdate || isAlwaysPerChat}
              onChange={(scope) => void props.save({ brainScope: scope === "session" ? "session" : "space" })}
            />
          </Row>,
          <Row key="provider" title="Runs on">
            <Choice
              label="Runs on"
              options={(providers.data ?? []).map((each) => ({ value: each.id, label: each.title }))}
              value={brain.provider ?? ""}
              disabled={!canChange}
              onChange={(provider) => {
                if (provider !== brain.provider) setTo(providers.data?.find((each) => each.id === provider))
              }}
            />
          </Row>,
          <Row
            key="machine"
            title="Machine"
            description={summaryOf(machines.find((each) => each.id === brain.machineTemplateId))}
          >
            <Choice
              label="Brain machine"
              options={[
                { value: standardMachine, label: "Ren’s standard machine" },
                ...machines.map((each) => ({ value: each.id, label: each.name })),
              ]}
              value={brain.machineTemplateId ?? standardMachine}
              disabled={!canChange}
              onChange={(value) =>
                void props.save({
                  brain: { provider: brain.provider, machineTemplateId: value === standardMachine ? null : value },
                })
              }
            />
          </Row>,
        ]}
      </Rows>
      {to ? <ChangeBrainDialog space={space} to={to} onClose={() => setTo(undefined)} /> : null}
    </Section>
  )
}

const offerLabel = (offer: SessionHandOffer) =>
  [offer.name, offer.ownerName, offer.isOnline ? undefined : "offline"].filter(Boolean).join(" · ")

function HandSection(props: { space: SpaceInfo; save: Save }) {
  const devices = useOffers(props.space.id, { isFresh: true })
  const canAdminister = useCanAdminister()
  const hand = props.space.defaultHand
  const current = Offers.find(devices.offers, hand)
  return (
    <Section title="Hand" description="Where file and shell commands run.">
      <Rows>
        {[
          <Row
            key="hand"
            title="Default for new chats"
            description={
              props.space.handProblem ??
              (props.space.isDefaultDeviceGone
                ? `The device that was the default is gone, or its owner took it back. New chats run on ${current?.name ?? "another device"}.`
                : "Existing chats keep their device. Anyone can pick another one for one chat.")
            }
          >
            <Choice
              label="Default for new chats"
              options={devices.offers.map((offer) => ({ value: Offers.keyOf(offer.hand), label: offerLabel(offer) }))}
              value={Offers.keyOf(hand)}
              disabled={!props.space.canUpdate || devices.loading}
              onChange={(value) => {
                const offer = devices.offers.find((each) => Offers.keyOf(each.hand) === value)
                if (offer) void props.save({ hand: offer.hand })
              }}
            />
          </Row>,
          ...(current?.sessionsPerMachine
            ? [
                <Row
                  key="limit"
                  title="Chats per machine"
                  description="When one is full, the next chat gets another copy. Admins change this for every space."
                >
                  <span className="text-sm tabular-nums">{current.sessionsPerMachine}</span>
                  {canAdminister ? (
                    <Link to="/settings/machines" className={buttonVariants({ variant: "outline", size: "sm" })}>
                      Edit in Machines
                    </Link>
                  ) : null}
                </Row>,
              ]
            : []),
        ]}
      </Rows>
    </Section>
  )
}

const statusOf = (compute: SpaceInfo["compute"]): { tone: StatusTone; label: string } | undefined => {
  if (compute.shutdown === "running") return { tone: "warn", label: "Shutting down" }
  if (compute.isPending) return { tone: "neutral", label: "Change pending" }
  return undefined
}

const descriptionOf = (compute: SpaceInfo["compute"]) => {
  if (compute.brainChange) return "The brain is changing. You can shut the space down when that has finished."
  if (compute.shutdown && compute.waitsForSave)
    return "A brain can’t save its chats right now, so Ren tries again for up to 10 minutes. Nothing is deleted before they are saved."
  return "Stops all work now. Each brain starts again with the space’s settings, and each chat on its own device, at the next message."
}

// oxlint-disable-next-line ren/no-comments -- A change of the brain waits for its next wake; a shutdown applies it now, at the cost of the work and files on the space's machines.
function ShutdownSection(props: { space: SpaceInfo }) {
  const { api } = RouterContext.useRouterContext()
  const [confirming, setConfirming] = useState(false)
  const shutdown = useMutation(api.space.shutdown.mutationOptions())
  const space = props.space
  const compute = space.compute
  const isRunning = compute.shutdown === "running"
  const status = statusOf(compute)
  const problems = compute.lastShutdown?.problems ?? []
  return (
    <Section title="Shutdown" description="Brains apply a change when they next wake.">
      <Rows>
        {[
          <Row
            key="shutdown"
            title="Shut down space"
            badge={status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : undefined}
            description={descriptionOf(compute)}
          >
            <Button
              variant="outline"
              size="sm"
              disabled={!space.canUpdate || isRunning || Boolean(compute.brainChange) || shutdown.isPending}
              onClick={() => setConfirming(true)}
            >
              {isRunning ? <Spinner data-icon="inline-start" /> : null}
              Shut down space
            </Button>
          </Row>,
          ...(compute.lastShutdown && problems.length > 0
            ? [
                <Row
                  key="report"
                  title="Last shutdown"
                  badge={<StatusBadge tone="error">{`${problems.length} not confirmed`}</StatusBadge>}
                  description={problems.join(" ")}
                />,
              ]
            : []),
        ]}
      </Rows>
      {confirming ? (
        <ConfirmDialog
          open
          onOpenChange={setConfirming}
          confirmation={{
            title: `Shut down ${space.name}`,
            description:
              "All work in this space stops. The files on its machines are deleted, and chat changes that were not saved may be lost.",
            action: "Shut down space",
          }}
          onConfirm={() =>
            shutdown.mutateAsync(
              { id: space.id },
              {
                onError: (error) =>
                  toast.error("Couldn’t shut down the space", { description: errorMessage(error), duration: Infinity }),
              },
            )
          }
        />
      ) : null}
    </Section>
  )
}

const changePollIntervalMs = 2000

const shutdownPollIntervalMs = 5000

const pollIntervalOf = (compute: SpaceInfo["compute"] | undefined) => {
  if (compute?.brainChange) return changePollIntervalMs
  return compute?.shutdown ? shutdownPollIntervalMs : false
}

export function SpaceComputeTab(props: { space: SpaceInfo }) {
  const { api } = RouterContext.useRouterContext()
  const queryClient = useQueryClient()
  const update = useMutation(api.space.update.mutationOptions())
  const space = useQuery({
    ...api.space.get.queryOptions({ idOrSlug: props.space.id }),
    initialData: props.space,
    refetchInterval: (query) => pollIntervalOf(query.state.data?.compute),
  }).data
  const save: Save = (change) =>
    update.mutateAsync(
      { id: space.id, ...change },
      {
        onSuccess: (updated) =>
          queryClient.setQueryData(api.space.get.queryOptions({ idOrSlug: space.id }).queryKey, updated),
        onError: (error) => toast.error("Could not save the space", { description: errorMessage(error) }),
      },
    )
  return (
    <div className="flex flex-col gap-10">
      <BrainSection space={space} save={save} />
      {/* oxlint-disable-next-line ren/no-comments -- Another brain can use other devices, so the end of a change reads them again. */}
      <HandSection key={`${space.brain.provider}:${space.compute.brainChange?.to}`} space={space} save={save} />
      <ShutdownSection space={space} />
    </div>
  )
}
