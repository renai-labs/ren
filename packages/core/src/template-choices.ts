export * as TemplateChoices from "./template-choices.js"

import { Agent } from "@ren/schema/agent"
import { Channel } from "@ren/schema/channel"
import { Infra } from "@ren/schema/infra"
import { Template } from "@ren/schema/template"
import { TemplateInstall } from "@ren/schema/template-install"

export interface Resolution {
  readonly agents: ReadonlyArray<{
    readonly source: string
    readonly name: string
    readonly declaration: Infra.SpaceDeclaration["agents"][string]
  }>
  readonly channels: ReadonlyArray<{
    readonly slug: string
    readonly declaration: Infra.SpaceDeclaration["channels"][string]
    readonly triggers: ReadonlyArray<Channel.TriggerSetting>
  }>
  readonly schedules: ReadonlyArray<{
    readonly slug: string
    readonly declaration: Infra.SpaceDeclaration["schedules"][string]
  }>
  readonly onboarding: ReadonlyArray<{ readonly slug: string; readonly task: Template.OnboardingTask }>
  readonly problems: ReadonlyArray<TemplateInstall.Problem>
}

export const resolve = (entry: Template.Entry, input: TemplateInstall.Input): Resolution => {
  const sourceAgents = Object.entries(entry.fragment.agents)
  const sourceNames = sourceAgents.map(([source]) => source)
  const sourceNameSet = new Set(sourceNames)
  const selectedNames =
    input.destination.kind === "new"
      ? sourceNames
      : (input.agents ?? sourceNames).filter((name) => sourceNameSet.has(name))
  const selected = new Set(selectedNames)
  const names = input.names ?? {}
  const agents = sourceAgents
    .filter(([source]) => selected.has(source))
    .map(([source, declaration]) => ({ source, name: names[source] ?? source, declaration }))
  const installedNames = agents.map((agent) => agent.name)
  const duplicateNames = [...Map.groupBy(installedNames, (name) => name)]
    .filter((group) => group[1].length > 1)
    .map((group) => group[0])
  const reservedNames = [...new Set(Object.values(names).filter((name) => Agent.reserved.has(name)))]
  const unknownSelected = (input.agents ?? []).filter((name) => !sourceNameSet.has(name))
  const provided = input.agents
  const subsetProblem =
    input.destination.kind === "new" &&
    provided !== undefined &&
    unknownSelected.length === 0 &&
    !(provided.length === sourceNames.length && sourceNames.every((name) => provided.includes(name)))
      ? [{ code: "agent-subset" as const, message: "The new space installs every agent in the template." }]
      : []
  const includedChannels = Object.entries(entry.fragment.channels).filter(
    ([, declaration]) =>
      !input.chatOnly &&
      (input.destination.kind === "new" || declaration.agent === undefined || selected.has(declaration.agent)),
  )
  const includedChannelSlugs = new Set(includedChannels.map(([slug]) => slug))
  const excludedBindings = Object.keys(input.bindings ?? {}).filter((key) => !includedChannelSlugs.has(key))

  const channels = includedChannels.map(([slug, declaration]) => ({
    slug,
    declaration,
    triggers: Object.entries(declaration.triggers ?? {}).map(([id, trigger]) =>
      trigger.prompt === undefined ? { id } : { id, prompt: trigger.prompt },
    ),
  }))
  const schedules = Object.entries(entry.fragment.schedules)
    .filter(() => input.destination.kind === "new")
    .map(([slug, declaration]) => ({ slug, declaration }))
  const onboarding = Object.entries(entry.onboarding)
    .filter(([, task]) => selected.has(task.agent))
    .map(([slug, task]) => ({ slug, task }))

  const problems: Array<TemplateInstall.Problem> = [
    ...unknownSelected.map((name) => ({
      code: "unknown-agent" as const,
      subject: name,
      message: `Unknown agent “${name}”.`,
    })),
    ...subsetProblem,
    ...duplicateNames.map((name) => ({
      code: "duplicate-agent-name" as const,
      subject: name,
      message: `Two agents are named “${name}”.`,
    })),
    ...reservedNames.map((name) => ({
      code: "reserved-agent-name" as const,
      subject: name,
      message: `The name “${name}” is reserved.`,
    })),
    ...excludedBindings.map((key) => ({
      code: "binding-skipped-channel" as const,
      subject: key,
      message: `Binding “${key}” applies to a skipped channel.`,
    })),
  ]

  return { agents, channels, schedules, onboarding, problems }
}
