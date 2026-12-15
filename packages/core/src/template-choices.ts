export * as TemplateChoices from "./template-choices.js"

import { Agent } from "@ren/schema/agent"
import { Channel } from "@ren/schema/channel"
import { Infra } from "@ren/schema/infra"
import { Primitive } from "@ren/schema/primitive"
import { Template } from "@ren/schema/template"
import { TemplateInstall } from "@ren/schema/template-install"
import { Slug } from "@ren/util/slug"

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
    .filter(([, group]) => group.length > 1)
    .map(([name]) => name)
  const reservedNames = [...new Set(Object.values(names).filter((name) => Agent.reserved.has(name)))]
  const unknownSelected = (input.agents ?? []).filter((name) => !sourceNameSet.has(name))
  const provided = input.agents
  const subsetProblem =
    input.destination.kind === "new" &&
    provided &&
    unknownSelected.length === 0 &&
    !(provided.length === sourceNames.length && sourceNames.every((name) => provided.includes(name)))
      ? [{ code: "agent-subset" as const, message: "The new space installs every agent in the template." }]
      : []
  const includedChannels = Object.entries(entry.fragment.channels).filter(
    ([, declaration]) =>
      !input.chatOnly && (input.destination.kind === "new" || !declaration.agent || selected.has(declaration.agent)),
  )
  const includedChannelSlugs = new Set(includedChannels.map(([slug]) => slug))
  const excludedBindings = Object.keys(input.bindings ?? {}).filter((key) => !includedChannelSlugs.has(key))

  const channels = includedChannels.map(([slug, declaration]) => ({
    slug,
    declaration,
    triggers: Object.entries(declaration.triggers ?? {}).map(([id, trigger]) =>
      trigger.prompt ? { id, prompt: trigger.prompt } : { id },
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

export const free = (used: Set<string>, base: string) => {
  const name = Slug.free(base, used, Primitive.maximumSlugLength)
  used.add(name)
  return name
}

export const nameAgents = (resolution: Resolution, input: TemplateInstall.Input, taken: ReadonlyArray<string>) => {
  const used = new Set([...taken, ...Agent.reserved])
  const problems: Array<TemplateInstall.Problem> = []
  const agents = resolution.agents.map((agent) => {
    if (!input.names?.[agent.source]) return { ...agent, name: free(used, agent.name) }
    if (used.has(agent.name) && !Agent.reserved.has(agent.name))
      problems.push({
        code: "agent-name-taken",
        message: `Agent name “${agent.name}” is already in use. Choose another name.`,
        subject: agent.name,
      })
    used.add(agent.name)
    return agent
  })
  return { agents, problems }
}

export const bind = (source: Template.Fragment, taken: ReadonlyArray<string>, folder: string | undefined) => {
  const used = new Set(taken)
  const names = new Map(
    Object.values(source.apps).flatMap((app) =>
      Object.keys(app.skills).map((skill) => [skill, free(used, skill)] as const),
    ),
  )
  const text = (value: string) =>
    value.replaceAll(/`([^`\n]+)`/gu, (original: string, path: string) => {
      if (folder && Object.hasOwn(source.memory, path)) return `\`${folder}/${path}\``
      const [skill, ...rest] = path.split("/")
      const name = skill && names.get(skill)
      return name ? `\`${[name, ...rest].join("/")}\`` : original
    })
  const apps = Object.entries(source.apps).map(([slug, app]) => ({
    slug,
    app: {
      ...app,
      skills: Object.fromEntries(
        Object.entries(app.skills).map(
          ([skill, content]) =>
            [
              names.get(skill) ?? skill,
              content.type === "content"
                ? {
                    ...content,
                    instructions: text(content.instructions),
                    files: Object.fromEntries(
                      Object.entries(content.files).map(([path, body]) => [
                        path,
                        path.endsWith(".md") ? text(body) : body,
                      ]),
                    ),
                  }
                : content,
            ] as const,
        ),
      ),
    },
  }))
  const instructions = [
    ...(folder
      ? [
          `Read \`${folder}/memory.md\` first. Use this space’s memory tools with the current spaceId. All template memory paths, including new files, belong under \`${folder}/\`. Keep the space root and other folders separate.`,
        ]
      : []),
    ...(names.size
      ? [
          `Installed skill IDs: ${[...names.values()].join(", ")}. Load each needed skill by ID with the skill tool. For skill/file references, load that skill first and resolve the file under its returned base directory.`,
        ]
      : []),
  ]
  const settings = (value: Template.Fragment["settings"]) => ({
    ...value,
    ...(value.instructions && { instructions: text(value.instructions) }),
    permissions: value.permissions.map((rule) =>
      rule.action === "skill" ? { ...rule, resource: names.get(rule.resource) ?? rule.resource } : rule,
    ),
  })
  return { apps, text, settings, instructions }
}
