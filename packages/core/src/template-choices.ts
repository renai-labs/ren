export * as TemplateChoices from "./template-choices.js"

import { Agent } from "@ren/schema/agent"
import { Channel } from "@ren/schema/channel"
import { Infra } from "@ren/schema/infra"
import { Schedule } from "@ren/schema/schedule"
import { Template } from "@ren/schema/template"
import { TemplateInstall } from "@ren/schema/template-install"
import { Schema } from "effect"

type Setting = NonNullable<Template.Entry["listing"]["setup"]>[string]

type SettingResult =
  | { readonly key: string; readonly setting: Setting; readonly problem: string }
  | { readonly key: string; readonly setting: Setting; readonly value: string }
  | {
      readonly key: string
      readonly setting: Setting
      readonly option: { readonly value: string | ReadonlyArray<string> }
    }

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
  readonly preferences: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly problems: ReadonlyArray<string>
}

export const resolve = (entry: Template.Entry, input: TemplateInstall.Input): Resolution => {
  const setup = entry.listing.setup ?? {}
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
  const reservedNames = [...new Set(installedNames.filter((name) => Agent.reserved.has(name)))]
  const unknownSelected = (input.agents ?? []).filter((name) => !sourceNameSet.has(name))
  const provided = input.agents
  const subsetProblem =
    input.destination.kind === "new" &&
    provided !== undefined &&
    unknownSelected.length === 0 &&
    !(provided.length === sourceNames.length && sourceNames.every((name) => provided.includes(name)))
      ? ["The new space installs every agent in the template."]
      : []
  const unknownAnswers = Object.keys(input.answers ?? {}).filter((key) => !Object.hasOwn(setup, key))
  const includedChannels = Object.entries(entry.fragment.channels).filter(
    ([, declaration]) =>
      !input.chatOnly &&
      (input.destination.kind === "new" || declaration.agent === undefined || selected.has(declaration.agent)),
  )
  const includedSchedules = Object.entries(entry.fragment.schedules).filter(() => input.destination.kind === "new")
  const includedChannelSlugs = new Set(includedChannels.map(([slug]) => slug))
  const includedScheduleSlugs = new Set(includedSchedules.map(([slug]) => slug))

  const isIncluded = (setting: Setting) => {
    if (setting.target.kind === "agent.preference") return selected.has(setting.target.resource)
    if (setting.target.kind === "channel.triggers") return includedChannelSlugs.has(setting.target.resource)
    return includedScheduleSlugs.has(setting.target.resource)
  }

  const defaultOptionKey = (setting: Setting): string | undefined => {
    if (setting.type === "timezone") return undefined
    if ("default" in setting) return setting.default
    if (setting.target.kind === "schedule.cron") {
      const cron = entry.fragment.schedules[setting.target.resource]?.cron
      return Object.entries(setting.options).find(([, option]) => option.value === cron)?.[0]
    }
    const declared = Object.keys(entry.fragment.channels[setting.target.resource]?.triggers ?? {})
    return Object.entries(setting.options).find(
      ([, option]) =>
        typeof option.value !== "string" &&
        option.value.length === declared.length &&
        option.value.every((trigger) => declared.includes(trigger)),
    )?.[0]
  }

  const excludedAnswers = Object.entries(setup)
    .filter(([key, setting]) => Object.hasOwn(input.answers ?? {}, key) && !isIncluded(setting))
    .map(([key]) => key)
  const excludedBindings = Object.keys(input.bindings ?? {}).filter((key) => !includedChannelSlugs.has(key))

  const settingResults: ReadonlyArray<SettingResult> = Object.entries(setup).flatMap(
    ([key, setting]): ReadonlyArray<SettingResult> => {
      if (!isIncluded(setting)) return []
      if (setting.type === "timezone") {
        const value = input.answers?.[key] ?? entry.fragment.schedules[setting.target.resource]?.timeZone
        return value !== undefined && Schema.is(Schedule.TimeZone)(value)
          ? [{ key, setting, value }]
          : [{ key, setting, problem: `Use an IANA time zone for “${setting.label}”.` }]
      }
      const optionKey = input.answers?.[key] ?? defaultOptionKey(setting)
      const option = optionKey === undefined ? undefined : setting.options[optionKey]
      return option === undefined
        ? [{ key, setting, problem: `Choose a listed option for “${setting.label}”.` }]
        : [{ key, setting, option }]
    },
  )

  const channels = includedChannels.map(([slug, declaration]) => {
    const sourceTriggers = declaration.triggers ?? {}
    const triggerIds =
      settingResults
        .flatMap((result) =>
          result.setting.target.kind === "channel.triggers" &&
          result.setting.target.resource === slug &&
          "option" in result &&
          typeof result.option.value !== "string"
            ? [result.option.value]
            : [],
        )
        .at(0) ?? Object.keys(sourceTriggers)
    const triggers = triggerIds.map((id) => {
      const prompt = sourceTriggers[id]?.prompt
      return prompt === undefined ? { id } : { id, prompt }
    })
    const common = {
      purpose: declaration.purpose,
      ...(declaration.agent === undefined ? {} : { agent: declaration.agent }),
      ...(declaration.fallback === undefined ? {} : { fallback: declaration.fallback }),
      ...(triggers.length === 0
        ? {}
        : {
            triggers: Object.fromEntries(
              triggers.map(
                (trigger) => [trigger.id, trigger.prompt === undefined ? {} : { prompt: trigger.prompt }] as const,
              ),
            ),
          }),
    }
    const resolvedDeclaration: Infra.SpaceDeclaration["channels"][string] =
      declaration.kind === "slack" ? { kind: "slack", ...common } : { kind: "github", ...common }
    return { slug, declaration: resolvedDeclaration, triggers }
  })

  const schedules = includedSchedules.map(([slug, declaration]) => {
    const cron =
      settingResults
        .flatMap((result) =>
          result.setting.target.kind === "schedule.cron" &&
          result.setting.target.resource === slug &&
          "option" in result &&
          typeof result.option.value === "string"
            ? [result.option.value]
            : [],
        )
        .at(0) ?? declaration.cron
    const timeZone =
      settingResults
        .flatMap((result) =>
          result.setting.target.kind === "schedule.timeZone" &&
          result.setting.target.resource === slug &&
          "value" in result
            ? [result.value]
            : [],
        )
        .at(0) ?? declaration.timeZone
    return { slug, declaration: { ...declaration, cron, timeZone } }
  })

  const preferenceEntries = settingResults.flatMap((result) =>
    result.setting.target.kind === "agent.preference" && "option" in result && typeof result.option.value === "string"
      ? [[result.setting.target.resource, result.key, result.option.value] as const]
      : [],
  )
  const preferences = Object.fromEntries(
    [...Map.groupBy(preferenceEntries, (preference) => preference[0])].map(
      ([agent, entries]) =>
        [agent, Object.fromEntries(entries.map((preference) => [preference[1], preference[2]] as const))] as const,
    ),
  )

  const problems = [
    ...unknownSelected.map((name) => `Unknown agent “${name}”.`),
    ...subsetProblem,
    ...duplicateNames.map((name) => `Two agents are named “${name}”.`),
    ...reservedNames.map((name) => `The name “${name}” is reserved.`),
    ...unknownAnswers.map((key) => `Unknown answer “${key}”.`),
    ...excludedAnswers.map((key) => `Answer “${key}” applies to a skipped resource.`),
    ...excludedBindings.map((key) => `Binding “${key}” applies to a skipped channel.`),
    ...settingResults.flatMap((result) => ("problem" in result ? [result.problem] : [])),
  ]

  return { agents, channels, schedules, preferences, problems }
}
