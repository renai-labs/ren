export * as AppDraft from "./app-draft.js"

import type { McpInspectionResult } from "@ren/client"
import { App } from "@ren/schema/app"
import { Mcp } from "@ren/schema/mcp"
import { Packages } from "@ren/schema/packages"
import { Primitive } from "@ren/schema/primitive"
import { Slug } from "@ren/util/slug"
import { Record, Schema } from "effect"
import { stringify } from "yaml"
import { Spec } from "./spec.js"
import { McpInspect } from "./mcp-inspect.js"

export type Source = Omit<typeof App.Declaration.Encoded, "icon"> & { readonly icon?: string | null | undefined }
type McpSource = NonNullable<Source["mcps"]>[string]
type SkillSource = NonNullable<Source["skills"]>[string]
type Requirement = NonNullable<Source["requiredCredentials"]>[number]

export const keyNames = { header: "X-API-Key", query: "api_key" } as const
type KeyIn = keyof typeof keyNames
export type Choice = Exclude<Mcp.Auth["type"], KeyIn> | "apiKey"
type OAuth = Extract<Mcp.Auth, { type: "oauth" }>
export type Endpoint = OAuth["tokenEndpointAuth"]

type Options<A> = ReadonlyArray<{ readonly value: A; readonly label: string; readonly unavailable?: string }>
export const choices: Options<Choice> = [
  { value: "none", label: "No Auth" },
  { value: "oauth", label: "OAuth 2.0" },
  { value: "bearer", label: "Bearer Token" },
  { value: "apiKey", label: "API Key" },
  { value: "basic", label: "Basic Auth", unavailable: "Not supported for now" },
]

export const endpoints: Options<Endpoint> = [
  { value: "none", label: "None (public client)" },
  { value: "client_secret_basic", label: "Client secret, basic" },
  { value: "client_secret_post", label: "Client secret, post" },
]

type Strings<K extends string> = Readonly<Record<K, string>>
type OptionalText<K extends string> = { readonly [key in K]?: string | undefined }

export interface Auth extends Strings<"scopes" | "clientId" | "header"> {
  readonly choice?: Exclude<Choice, "basic"> | undefined
  readonly credential?: Requirement
  readonly oauth: Omit<OAuth, "type" | "tokenEndpointAuth" | "scopes">
  readonly endpoint: Endpoint
  readonly keyIn: KeyIn
}

export type Row = Strings<"key" | "name" | "value"> & {
  readonly requirement?: Pick<Requirement, "optional" | "description">
}
export const row = (name = "", value = ""): Row => ({ key: crypto.randomUUID(), name, value })

interface Fields extends OptionalText<"slug" | "name" | "description"> {
  readonly secrets: ReadonlyArray<Row>
  readonly extra: ReadonlyArray<Requirement>
}

export type { Server as Mcp }
interface Server extends Fields, Strings<"key" | "source">, OptionalText<"cwd"> {
  readonly auth: Auth
  readonly values: Strings<"bearer" | "apiKey">
  readonly env: ReadonlyArray<Row>
  readonly timeouts: Strings<keyof Mcp.Timeouts>
  readonly kept?: McpSource | undefined
}

export interface Draft extends Fields {
  readonly icon?: string | null | undefined
  readonly mcps: ReadonlyArray<Server>
  readonly skills: ReadonlyArray<{ readonly slug: string; readonly skill: SkillSource }>
  readonly packages: Strings<keyof Packages.Info>
  readonly buildCommands: string
  readonly dependsOn: ReadonlyArray<string>
  readonly webhooks: Source["webhooks"]
}

export type Inspected = (url: string) => McpInspectionResult | undefined

const emptyAuth: Auth = { oauth: {}, scopes: "", clientId: "", endpoint: "none", header: "", keyIn: "header" }

const quoted = /"([^"]*)"|'([^']*)'|(\S+)/gu

const commandOf = (text: string) => [...text.matchAll(quoted)].map((match) => match[1] ?? match[2] ?? match[3] ?? "")

const quote = (part: string) => (/[\s"]/u.test(part) ? `'${part}'` : part)

export const targetOf = (mcp: Pick<Server, "source" | "kept">) => {
  const source = mcp.source.trim()
  const url = mcp.kept ? undefined : McpInspect.urlOf(source)
  return {
    url,
    inspect: url?.protocol === "https:" ? url.href : undefined,
    local: !mcp.kept && !url && source.length > 0 && !/^https?:/iu.test(source),
  }
}

const runnerWords = new Set(["run", "dlx", "exec", "x"])

const localNameOf = (source: string) => {
  const parts = commandOf(source)
  const target = parts.slice(1).find((part) => !part.startsWith("-") && !runnerWords.has(part)) ?? parts.at(0) ?? ""
  return (target.split("/").at(-1) ?? target).replace(/@[^@]*$/u, "") || target
}

const partOf = (mcp: Server, inspected: Inspected) => {
  const { url, local, inspect } = targetOf(mcp)
  const inspection = inspect ? inspected(inspect) : undefined
  const { title, name, description } = inspection?.server ?? {}
  const host = url?.hostname
  const label = [title, name, host].find(Boolean) ?? (local ? localNameOf(mcp.source) : "")
  const about = description || (host ? `Tools from ${host}` : "")
  return { mcp, url, local, inspection, name: label, description: about, slug: slugOf(name || label) }
}

const slugOf = (name: string) => Slug.of(name, Primitive.maximumSlugLength)

const iconOf = (first: ReturnType<typeof partOf> | undefined) => {
  const icon = first?.inspection?.server?.icon
  if (icon && URL.parse(icon)?.protocol === "https:") return icon
  return first?.url?.protocol === "https:" ? `https://${first.url.hostname}/favicon.ico` : null
}

export const resolve = (draft: Draft, inspected: Inspected) => {
  const parts = draft.mcps
    .filter((mcp) => mcp.kept !== undefined || mcp.source.trim())
    .map((mcp) => partOf(mcp, inspected))
  const first = parts.at(0)
  const { name: title, description } = first ?? {}
  const { skill, slug = "" } = draft.skills.at(0) ?? {}
  const { name = title || slug, icon = iconOf(first) } = draft
  const identity = {
    name,
    slug: draft.slug ?? slugOf(name),
    description: draft.description ?? (description || (skill?.type === "content" ? skill.description : slug)),
    icon,
  }
  const taken = new Set<string>()
  const mcps = parts.map((part) => {
    const mcp = part.mcp
    const defaults = parts.length === 1 ? identity : part
    const { slug: wanted = defaults.slug, name = defaults.name, description = defaults.description } = mcp
    const slug = Slug.free(wanted || "mcp", taken, Primitive.maximumSlugLength)
    taken.add(slug)
    const { choice, org, note } = McpInspect.suggestion(part.inspection?.auth)
    const header = mcp.auth.header || keyNames[mcp.auth.keyIn]
    return Object.assign(part, { slug, name, description, choice: mcp.auth.choice ?? choice, org, note, header })
  })
  return { draft, identity, mcps }
}

export type Resolution = ReturnType<typeof resolve>
export type Resolved = Resolution["mcps"][number]

const words = (text: string) => text.split(/[\s,]+/u).filter(Boolean)

const authOf = ({ mcp, choice, local, header }: Resolved): Mcp.Auth => {
  const auth = mcp.auth
  if (local || !choice || choice === "none") return { type: "none" }
  const credential = auth.credential?.name
  if (choice === "bearer") return { type: choice, credential: credential ?? "bearerToken" }
  if (choice === "apiKey") return { type: auth.keyIn, name: header, credential: credential ?? "apiKey" }
  const { client, ...options } = auth.oauth
  const scopes = words(auth.scopes)
  const clientId = auth.clientId.trim()
  return {
    type: "oauth",
    ...options,
    tokenEndpointAuth: clientId ? auth.endpoint : "none",
    ...(scopes.length && { scopes }),
    ...(clientId && { client: { ...client, clientId } }),
  }
}

const filled = (rows: ReadonlyArray<Row>) => rows.filter((row) => row.name.trim())

const requirementsOf = (
  fields: Fields,
  required: readonly Requirement[] = filled(fields.secrets).map(({ name, requirement }) => {
    const env: Requirement = { kind: "env", name: name.trim() }
    return Object.assign(env, requirement)
  }),
) => {
  const names = new Set(required.map((each) => each.name))
  const declared = required.map(({ optional, ...field }) => (optional ? { ...field, optional } : field))
  return [...declared, ...fields.extra.filter((each) => !names.has(each.name))]
}

const transportOf = ({ mcp, url, local }: Resolved) => {
  if (!local) return { type: "remote", url: url?.href ?? mcp.source.trim() }
  const literals = filled(mcp.env)
  return {
    type: "local",
    command: commandOf(mcp.source),
    ...(mcp.cwd && { cwd: mcp.cwd }),
    ...(literals.length > 0 && { env: Object.fromEntries(literals.map((row) => [row.name.trim(), row.value])) }),
  }
}

const declarationOf = (resolved: Resolved) => {
  const { mcp, name, description, local } = resolved
  if (mcp.kept) return { ...mcp.kept, name, description }
  const specified = Record.filter(mcp.timeouts, (value) => Boolean(value.trim()))
  const auth = authOf(resolved)
  const required: Requirement[] =
    auth.type === "oauth" && resolved.org
      ? [{ kind: "oauth_app", name }]
      : Mcp.credentialsOf(auth).map((name) => mcp.auth.credential ?? { kind: "secret", name })
  return {
    name,
    description,
    transport: transportOf(resolved),
    auth,
    ...(Object.keys(specified).length && { timeouts: Record.map(specified, Number) }),
    requiredCredentials: requirementsOf(mcp, local ? undefined : required),
  }
}

const candidateOf = ({ draft, identity, mcps }: Resolution) => {
  const icon = identity.icon?.trim()
  const packages = Record.filter(Record.map(draft.packages, words), (list) => list.length > 0)
  const buildCommands = draft.buildCommands
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
  return {
    name: identity.name,
    description: identity.description,
    ...(icon && { icon }),
    requiredCredentials: requirementsOf(draft),
    ...((Object.keys(packages).length || buildCommands.length) && { environment: { packages, buildCommands } }),
    skills: Object.fromEntries(draft.skills.map((each) => [each.slug, each.skill])),
    mcps: Object.fromEntries(mcps.map((each) => [each.slug, declarationOf(each)])),
    ...(draft.dependsOn.length > 0 && { dependsOn: draft.dependsOn }),
    webhooks: draft.webhooks ?? {},
  }
}

export type Problem = Spec.Problem
export type Declaration = typeof App.Declaration.Type
export type Checked = Spec.Checked<Declaration>
const decode = Spec.decoder(App.Declaration)

const isSlug = Schema.is(Primitive.Slug)

const remote = (each: Resolved) => !each.mcp.kept && !each.local

export const read = (resolved: Resolution, text?: string): Checked => {
  if (text !== undefined) return Spec.read(text, decode)
  const checked = decode(candidateOf(resolved))
  const slug = isSlug(resolved.identity.slug)
    ? []
    : [{ path: "slug", message: "Use lowercase letters and digits, joined by single dashes, for the slug." }]
  const authProblems = resolved.mcps
    .filter((each) => remote(each) && !each.choice)
    .map((each) => ({ path: `mcps.${each.slug}.auth`, message: "Pick how Ren signs in to this server." }))
  if (!slug.length && !authProblems.length) return checked
  const errors = checked._tag === "invalid" ? checked.problems : []
  return { _tag: "invalid", problems: [...slug, ...authProblems, ...errors] }
}

export const write = (source: Resolution) => {
  const text = stringify(candidateOf(source))
  return { text, entered: text, source }
}

export const label = Spec.label

const authFrom = ({ auth, requiredCredentials }: McpSource): Auth | undefined => {
  if (auth.type === "basic") return
  if (auth.type === "none") return { ...emptyAuth, choice: auth.type }
  if ("credential" in auth) {
    const credential =
      requiredCredentials?.find((each) => each.name === auth.credential) ??
      ({ kind: "secret", name: auth.credential } as const)
    if (auth.type === "bearer") return { ...emptyAuth, choice: auth.type, credential }
    return { ...emptyAuth, choice: "apiKey", header: auth.name, keyIn: auth.type, credential }
  }
  const { type, scopes, tokenEndpointAuth, ...oauth } = auth
  return {
    ...emptyAuth,
    choice: type,
    oauth,
    scopes: scopes?.join(" ") ?? "",
    clientId: oauth.client?.clientId ?? "",
    endpoint: tokenEndpointAuth,
  }
}

const envOf = (requirements: ReadonlyArray<Requirement> = []) => {
  const { env, extra } = Object.groupBy(requirements, (each) => (each.kind === "env" ? "env" : "extra"))
  const secrets = env?.map(({ name, ...requirement }) => Object.assign(row(name), { requirement })) ?? []
  return { secrets, extra: extra ?? [] }
}

const transportFields = (mcp: McpSource): Partial<Server> => {
  const { transport, requiredCredentials } = mcp
  if (transport.type === "remote") {
    const auth = authFrom(mcp)
    const extra = (requiredCredentials ?? []).filter((each) => each.name !== auth?.credential?.name)
    if (auth) return { source: transport.url, auth, extra }
  }
  if (transport.type === "local" && mcp.auth.type === "none")
    return {
      source: transport.command.map(quote).join(" "),
      cwd: transport.cwd,
      env: Object.entries(transport.env ?? {}).map(([name, value]) => row(name, value)),
      ...envOf(requiredCredentials),
    }
  return { kept: mcp }
}

export const emptyMcp = (previous?: Server, timeouts?: Mcp.Timeouts): Server => ({
  key: previous?.key ?? crypto.randomUUID(),
  source: "",
  auth: emptyAuth,
  values: previous?.values ?? { bearer: "", apiKey: "" },
  env: [],
  secrets: [],
  timeouts: Record.map(Mcp.Timeouts.fields, (_, key) => String(timeouts?.[key] ?? "")),
  extra: [],
})

const serversOf = (source?: Source, previous?: Resolution) => {
  const earlier = new Map(previous?.mcps.map((entry) => [entry.slug, entry]))
  return Object.entries(source?.mcps ?? {}).map(([slug, mcp]) => {
    const entry = earlier.get(slug)
    const same = entry?.url && mcp.transport.type === "remote" && entry.url.href === URL.parse(mcp.transport.url)?.href
    return { slug, mcp, prior: same ? entry : undefined }
  })
}

export const fromSource = (source?: Source, slug?: string, previous?: Resolution): Draft => {
  const { environment, skills, dependsOn, requiredCredentials, webhooks } = source ?? {}
  const servers = serversOf(source, previous)
  const parent = servers.length === 1 ? source : undefined
  const mcps = servers.map(({ slug, mcp, prior }) => {
    const server = emptyMcp(prior?.mcp, mcp.timeouts)
    return Object.assign(server, transportFields(mcp), {
      slug,
      name: mcp.name === parent?.name ? undefined : mcp.name,
      description: mcp.description === parent?.description ? undefined : mcp.description,
    })
  })
  return {
    ...(source && { name: source.name, slug, description: source.description, icon: source.icon ?? null }),
    mcps: source ? mcps : [emptyMcp()],
    skills: Object.entries(skills ?? {}).map(([slug, skill]) => ({ slug, skill })),
    packages: Record.map(Packages.Info.fields, (_, key) => environment?.packages?.[key]?.join(" ") ?? ""),
    buildCommands: environment?.buildCommands?.join("\n") ?? "",
    dependsOn: dependsOn ?? [],
    ...envOf(requiredCredentials),
    webhooks: webhooks ?? {},
  }
}

export const creation = (declaration: Declaration, resolved: Resolution) => ({
  slug: resolved.draft.slug ?? slugOf(declaration.name),
  credentials: serversOf(declaration, resolved).flatMap(({ slug, mcp: { auth }, prior }) => {
    if (!prior?.url || !("credential" in auth)) return []
    const value = prior.mcp.values[auth.type === "bearer" ? "bearer" : "apiKey"].trim()
    return value ? [{ slug, host: prior.url.hostname, fields: { [auth.credential]: value } }] : []
  }),
})

export const signsIn = (mcps: ReadonlyArray<Resolved>) => mcps.some((each) => remote(each) && each.choice === "oauth")
