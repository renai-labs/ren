export * as EnvironmentForm from "./environment-form.js"

import type { EnvironmentTemplateInfo, EnvironmentTemplateNetworking, JsonValue } from "@ren/client"
import { Predicate, Record } from "effect"

export type Config = { [key: string]: JsonValue }

export const refreshEvery = 5000

export const providerOption = ({ id, title }: { id: string; title: string }) => ({ value: id, label: title })

export const unrestricted: EnvironmentTemplateNetworking = { type: "unrestricted" }

export const hosts = (network: EnvironmentTemplateNetworking) =>
  network.type === "limited" ? "Only listed hosts" : "Any host"

export const isNode = (value: JsonValue | undefined): value is Config => Predicate.isObject(value)

export const object = (value: JsonValue | undefined): Config => (isNode(value) ? value : {})

export const draftOf = (template: EnvironmentTemplateInfo | undefined, provider = "") => ({
  name: template?.name ?? "",
  provider: template?.provider ?? provider,
  config: object(template?.config),
  sessionsPerEnvironment: template?.sessionsPerEnvironment ?? 8,
  networking: template?.networking ?? unrestricted,
})

export const lines = (value: JsonValue | undefined) =>
  Array.isArray(value) ? value.filter(Predicate.isString) : undefined

const cleanLines = (lines: string[]) => lines.map((line) => line.trim()).filter(Boolean)

// oxlint-disable-next-line ren/no-comments -- Lines stay as typed while the form is open; the saved config drops empty lines.
const cleaned = (config: Config): Config =>
  Record.map(config, (value): JsonValue => {
    const list = lines(value)
    if (list) return cleanLines(list)
    return isNode(value) ? cleaned(value) : value
  })

export const fields = ({ config, networking, name, sessionsPerEnvironment }: ReturnType<typeof draftOf>) => ({
  name,
  sessionsPerEnvironment,
  config: cleaned(config),
  networking:
    networking.type === "limited" ? { ...networking, allowedHosts: cleanLines(networking.allowedHosts) } : networking,
})
