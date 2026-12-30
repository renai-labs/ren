export * as MachineForm from "./machine-form.js"

import type { MachineProviderInfo, MachineTemplateInfo, MachineTemplateNetworking, JsonValue } from "@ren/client"

export type Config = { [key: string]: JsonValue }

export type Node = { readonly [key: string]: JsonValue }

export const unrestricted: MachineTemplateNetworking = { type: "unrestricted" }

export const isNode = (value: JsonValue | undefined): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export interface Draft {
  readonly name: string
  readonly provider: string
  readonly config: Config
  readonly sessionsPerMachine: number
  readonly networking: MachineTemplateNetworking
}

export const draftOf = (
  template: MachineTemplateInfo | undefined,
  providers: ReadonlyArray<MachineProviderInfo>,
): Draft => {
  if (!template)
    return {
      name: "",
      provider: providers.at(0)?.id ?? "",
      config: {},
      sessionsPerMachine: 8,
      networking: unrestricted,
    }
  return {
    name: template.name,
    provider: template.provider,
    config: isNode(template.config) ? { ...template.config } : {},
    sessionsPerMachine: template.sessionsPerMachine,
    networking: template.networking,
  }
}

const cleanedValue = (value: JsonValue): JsonValue => {
  if (Array.isArray(value))
    return value.flatMap((line) => (typeof line === "string" && line.trim() ? [line.trim()] : []))
  if (isNode(value)) return cleaned({ ...value })
  return value
}

// oxlint-disable-next-line ren/no-comments -- Lines stay as typed while the form is open; the saved config drops empty lines.
export const cleaned = (config: Config): Config =>
  Object.fromEntries(Object.entries(config).map((entry) => [entry[0], cleanedValue(entry[1])]))

export const cleanedNetworking = (networking: MachineTemplateNetworking): MachineTemplateNetworking =>
  networking.type === "limited"
    ? { ...networking, allowedHosts: networking.allowedHosts.map((host) => host.trim()).filter(Boolean) }
    : networking

export const without = (config: Config, key: string): Config =>
  Object.fromEntries(Object.entries(config).filter((entry) => entry[0] !== key))
