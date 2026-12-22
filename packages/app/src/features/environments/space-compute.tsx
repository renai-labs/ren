import type { EnvironmentTemplateInfo, SpaceInfo } from "@ren/client"
import { Spinner } from "@ren/ui/spinner"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ConfirmButton } from "../../components/confirm-dialog.js"
import { Row, Rows } from "../../components/page.js"
import { StatusBadge } from "../../components/status-badge.js"
import { Choice, type ChoiceOption } from "../../components/settings-shared.js"
import { reportFailure } from "../../lib/errors.js"
import { useSpaceUpdate } from "../../lib/use-spaces.js"
import { RouterContext } from "../../lib/router-context.js"
import { Machines } from "../../lib/machines.js"
import { EnvironmentForm } from "./environment-form.js"

const scopes = [
  { value: "space", label: "Per space" },
  { value: "session", label: "Per chat" },
] as const

const summaryOf = (machine: EnvironmentTemplateInfo | undefined) => {
  if (!machine) return "Ren’s standard size, any host."
  const { cpuCount, memoryMiB } = EnvironmentForm.object(machine.config)
  return [
    typeof cpuCount === "number" && cpuCount && `${cpuCount} vCPU`,
    typeof memoryMiB === "number" && memoryMiB && `${memoryMiB / 1024} GB`,
    EnvironmentForm.hosts(machine.networking).toLowerCase(),
  ]
    .filter(Boolean)
    .join(" · ")
}

function useMachines(listed: readonly EnvironmentTemplateInfo[], selected: string | null, provider?: string | null) {
  const { api } = RouterContext.useRouterContext()
  const current = useQuery({
    ...api["environment-template"].get.queryOptions({ idOrSlug: selected ?? "" }),
    enabled: Boolean(selected),
  }).data
  const all = current && !listed.some((each) => each.id === current.id) ? [...listed, current] : listed
  const hand = provider === undefined
  const available = all.filter(
    (each) => (hand || each.provider === provider) && (each.image || each.buildStatus === "ready"),
  )
  return {
    summary: summaryOf(available.find((each) => each.id === selected)),
    options: available.map(({ id, name }) => ({ value: id, label: hand ? `${name}, separate machine` : name })),
  }
}

export function SpaceComputeTab({ space }: { space: SpaceInfo }) {
  const { api, client } = RouterContext.useRouterContext()
  const save = useSpaceUpdate(space.id).save
  const providers = useQuery(api.environmentProvider.brains.queryOptions())
  const machines = useQuery(Machines.options(client))
  const listed = machines.data ?? []
  const { brain, hand } = space
  const remote = hand.placement === "remote" ? hand.environmentTemplateId : null
  const brains = useMachines(listed, brain.environmentTemplateId, brain.provider)
  const hands = useMachines(listed, remote)
  const colocate =
    providers.data?.some((each) => each.id === brain.provider && each.canColocate) ?? hand.placement === "colocated"
  const choice = <V extends string>(
    label: string,
    value: V,
    options: readonly ChoiceOption<V>[],
    onChange: (value: V) => void,
  ) => (
    <span className="flex h-8 min-w-24 items-center justify-end">
      {(providers.isPending || machines.isPending) && !options.some((option) => option.value === value) ? (
        <Spinner aria-label={`Loading ${label}`} />
      ) : (
        <Choice label={label} options={options} value={value} disabled={!space.canUpdate} onChange={onChange} />
      )}
    </span>
  )
  const setBrain = (provider: string | null, environmentTemplateId: string | null = null) =>
    save({ brain: { provider, environmentTemplateId } })
  const setMachine = (id: string) => setBrain(brain.provider, id === "standard" ? null : id)
  const setHand = (placement: string) =>
    save({
      hand:
        placement === "none" || placement === "colocated"
          ? { placement }
          : { placement: "remote", environmentTemplateId: placement },
    })
  const providerOptions = providers.data?.map(EnvironmentForm.providerOption) ?? []
  const brainOptions = [{ value: "standard", label: "Ren’s standard machine" }, ...brains.options]
  const handOptions = [
    ...(colocate ? [{ value: "colocated", label: "The brain’s machine" }] : []),
    ...hands.options,
    { value: "none", label: "No tools" },
  ]
  return (
    <div className="flex flex-col gap-10">
      <Rows title="Brain" description="Where the agent runs.">
        <Row title="Brain scope" description="Applies to new chats only. Existing chats keep their brain.">
          {choice("Brain scope", space.brainScope, scopes, (brainScope) => save({ brainScope }))}
        </Row>
        <Row title="Provider">{choice("Brain provider", brain.provider ?? "", providerOptions, setBrain)}</Row>
        <Row title="Machine" description={brains.summary}>
          {choice("Brain machine", brain.environmentTemplateId ?? "standard", brainOptions, setMachine)}
        </Row>
      </Rows>
      <Rows title="Hand" description="Where file and shell commands run.">
        <Row title="Machine" description={remote === null ? undefined : hands.summary}>
          {choice("Hand machine", remote ?? hand.placement, handOptions, setHand)}
        </Row>
      </Rows>
      <ShutdownSection space={space} />
    </div>
  )
}

// oxlint-disable-next-line ren/no-comments -- A change waits for each brain's next wake; a shutdown applies it now, at the cost of the work and files on the space's machines.
function ShutdownSection(props: { space: SpaceInfo }) {
  const { api } = RouterContext.useRouterContext()
  const shutdown = useMutation(api.space.shutdown.mutationOptions())
  const space = useQuery({
    ...api.space.get.queryOptions({ idOrSlug: props.space.id }),
    initialData: props.space,
    refetchInterval: (query) => (query.state.data?.compute.shutdown ? EnvironmentForm.refreshEvery : false),
  }).data
  const compute = space.compute
  const isRunning = compute.shutdown === "running"
  const status = isRunning ? "Shutting down" : compute.isPending && "Change pending"
  const problems = compute.lastShutdown?.problems ?? []
  const onError = reportFailure("Couldn’t shut down the space")
  return (
    <Rows title="Shutdown" description="Brains apply a change to the brain or hand when they next wake.">
      <Row
        title="Shut down space"
        badge={status ? <StatusBadge tone={isRunning ? "warn" : "neutral"}>{status}</StatusBadge> : undefined}
        description="Stops all work now. Each brain and hand starts again with the space’s settings at the next message."
      >
        <ConfirmButton
          variant="outline"
          size="sm"
          disabled={!space.canUpdate || isRunning || shutdown.isPending}
          confirmation={{
            title: `Shut down ${space.name}`,
            description:
              "All work in this space stops. The files on its machines are deleted, and chat changes that were not saved may be lost.",
            action: "Shut down space",
          }}
          onConfirm={() => shutdown.mutateAsync({ id: space.id }, { onError })}
        >
          {isRunning ? <Spinner data-icon="inline-start" /> : null}
          Shut down space
        </ConfirmButton>
      </Row>
      {problems.length > 0 ? (
        <Row
          title="Last shutdown"
          badge={<StatusBadge tone="error">{`${problems.length} not confirmed`}</StatusBadge>}
          description={problems.join(" ")}
        />
      ) : null}
    </Rows>
  )
}
