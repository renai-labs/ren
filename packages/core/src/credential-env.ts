export * as CredentialEnv from "./credential-env.js"

import type { PullEnv } from "@ren/brain-api/ren-api"
import type { AppCatalog } from "@ren/schema/app-catalog"
import type { Credential } from "@ren/schema/credential"
import type { Workload } from "@ren/schema/workload"
import { Context, Effect, Layer, Option, Record } from "effect"
import { AppProfiles } from "./app/profiles.js"
import { CredentialSource } from "./credential-source.js"
import { Credentials } from "./credentials.js"
import { GitHubApp } from "./github-app.js"
import { PersonCredentials } from "./person-credentials.js"

// oxlint-disable-next-line ren/no-comments -- The values of delivered keys are always in their own list here. Only Brains.pull puts them into the variables, for a brain that knows no such list.
export type Env = Required<PullEnv>

export interface Pulled {
  readonly env: Env
  readonly decryptList: Credential.DecryptList
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- A credential keeps only its host, so the ports come from the MCP servers' addresses.
  readonly of: (workload: Workload.Info, mcps: ReadonlyArray<AppCatalog.McpEntry>) => Effect.Effect<Pulled>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/CredentialEnv") {}

const none: Env = { variables: {}, delivered: {}, placeholders: {} }

const portsOf = (mcps: ReadonlyArray<AppCatalog.McpEntry>) =>
  mcps.flatMap((mcp) => {
    const address = mcp.url ?? (mcp.declaration.transport.type === "remote" ? mcp.declaration.transport.url : "")
    const url = mcp.label ? URL.parse(address) : null
    return url ? Credentials.portsOf(url) : []
  })

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    of: (_workload, mcps) => Effect.succeed({ env: none, decryptList: Credentials.decryptListOf([], portsOf(mcps)) }),
  }),
)

// oxlint-disable-next-line ren/no-comments -- A name in the later env wins over the same name in the earlier one, in each list.
const merged = (earlier: Env, later: Env): Env => {
  const names = new Set(Object.values(later).flatMap((list) => Object.keys(list)))
  const kept = (list: Readonly<Record<string, string>>) => Record.filter(list, (_, name) => !names.has(name))
  return {
    variables: { ...kept(earlier.variables), ...later.variables },
    delivered: { ...kept(earlier.delivered), ...later.delivered },
    placeholders: { ...kept(earlier.placeholders), ...later.placeholders },
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const credentials = yield* Credentials.Service
    const profiles = yield* AppProfiles.Service
    const github = yield* GitHubApp.Service
    const people = yield* PersonCredentials.Service
    const sources = yield* CredentialSource.Service
    return Service.of({
      of: Effect.fn("CredentialEnv.of")(function* (workload: Workload.Info, mcps: ReadonlyArray<AppCatalog.McpEntry>) {
        const scope = yield* credentials.scopeOf(workload)
        if (Option.isNone(scope)) return { env: none, decryptList: Credentials.decryptListOf([], portsOf(mcps)) }
        const reached = yield* profiles.reachable(scope.value)
        const profileIds = reached.map((profile) => profile.id)
        const organizationId = scope.value.organizationId
        const person = yield* Option.match(scope.value.person, {
          onNone: () => Effect.succeedNone,
          onSome: (userId) => people.account(organizationId, userId, GitHubApp.label),
        })
        const installed = Option.isSome(yield* github.installationOf(organizationId))
        return {
          env: merged(
            Option.match(github.client, {
              onNone: () => none,
              onSome: (client) =>
                installed || Option.isSome(person) ? GitHubApp.variables(client.settings, person) : none,
            }),
            yield* credentials.environment(scope.value, profileIds),
          ),
          decryptList: Credentials.decryptListOf(yield* sources.candidates(scope.value, profileIds), portsOf(mcps)),
        }
      }),
    })
  }),
)
