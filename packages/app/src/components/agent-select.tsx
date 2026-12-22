import { useQuery } from "@tanstack/react-query"
import { IconChevronDown } from "@tabler/icons-react"
import { ModelChoice } from "@ren/chat"
import { InputGroupButton } from "@ren/ui/input-group"
import { Picker } from "./picker.js"
import { Agents } from "../lib/agents.js"
import { RouterContext } from "../lib/router-context.js"
import { useModels } from "../lib/use-models.js"
import { Webhooks } from "../lib/webhooks.js"
import { ProviderMark } from "./provider-mark.js"

type Selection = { spaceId: string; value: string; onChange: (agentId: string) => void }

const standard = { value: Webhooks.defaultAgent, label: "Space default", description: "The space’s default settings" }

function useChoices(props: Selection, models?: ReturnType<typeof useModels>) {
  const { api } = RouterContext.useRouterContext()
  const agents = useQuery(Agents.pickerOptions(api, props.spaceId))
  const lookup = models && Agents.modelLookup(models.models)
  const fallback = models && ModelChoice.find(models.models, models.fallback)
  const options = (agents.data?.items ?? [])
    .filter((agent) => agent.organizationId !== null)
    .map(({ id, name, description, settings }) => ({
      value: id,
      label: name,
      description,
      model: lookup?.(settings.model) ?? fallback,
    }))
  options.unshift({ ...standard, model: fallback })
  const current = options.find((option) => option.value === props.value)
  const label = current?.label ?? (agents.isPending ? "Loading agent…" : "Agent unavailable")
  return { options, current, label }
}

export function AgentPicker(props: Selection) {
  const { options, current, label } = useChoices(props, useModels(props.spaceId))
  const mark = (choice: typeof current) =>
    choice?.model ? <ProviderMark provider={ModelChoice.vendorOf(choice.model)} /> : null
  const choices = options.map((choice) => ({
    id: choice.value,
    name: choice.label,
    keywords: [choice.label, choice.model?.name ?? ""],
    icon: <span className="flex size-4 shrink-0">{mark(choice)}</span>,
    content: (
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex h-5 min-w-0 items-center gap-1.5">
          <span className="truncate font-medium">{choice.label}</span>
          {choice.model ? <span className="truncate text-muted-foreground">{choice.model.name}</span> : null}
        </span>
        {choice.description ? (
          <span className="truncate text-xs text-muted-foreground">{choice.description}</span>
        ) : null}
      </span>
    ),
  }))
  return (
    <Picker.Popup
      side="top"
      className="w-80 gap-0 p-0"
      onChange={props.onChange}
      trigger={
        <InputGroupButton
          size="sm"
          aria-label="Agent"
          className="max-w-full min-w-0 pr-1.5 font-normal text-muted-foreground"
        />
      }
      content={(select) => (
        <Picker.Options
          label="Agent"
          search="Search agents…"
          empty="No agents match"
          value={props.value}
          choices={choices}
          onChange={select}
        />
      )}
    >
      {mark(current)}
      <span className="truncate">{label}</span>
      {current?.model ? (
        <>
          <span aria-hidden>·</span>
          <span className="truncate">{current.model.name}</span>
        </>
      ) : null}
      <IconChevronDown />
    </Picker.Popup>
  )
}
