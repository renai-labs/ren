export * as MachineNetwork from "./machine-network.js"

import { Credential } from "@ren/schema/credential"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Workload } from "@ren/schema/workload"
import { Context, Effect, Layer, Option } from "effect"
import { AppProfiles } from "./app/profiles.js"
import { AppResolve } from "./app/resolve.js"
import { Bundles } from "./bundles.js"
import { CredentialSource } from "./credential-source.js"
import { Credentials } from "./credentials.js"
import { Deployment } from "./deployment.js"
import { Models } from "./models.js"

export const packageManagerHosts = [
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "deb.debian.org",
  "security.debian.org",
  "archive.ubuntu.com",
  "security.ubuntu.com",
  "proxy.golang.org",
  "sum.golang.org",
]

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- None for unrestricted networking; for limited, every host the machine of the workload may reach, Ren's own included, sorted so that two lists compare.
  readonly hostsOf: (
    workload: Workload.Info,
    networking: MachineTemplate.Networking,
  ) => Effect.Effect<Option.Option<ReadonlyArray<string>>>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/MachineNetwork") {}

const hostOf = (url: string) => Option.fromNullishOr(URL.parse(url)?.hostname)

// oxlint-disable-next-line ren/no-comments -- Whether a machine's host list lets it reach a host, as its provider reads the list: `*.x.com` covers the subdomains of x.com and x.com itself.
export const allows = (hosts: ReadonlyArray<string>, host: string) => {
  const name = host.toLowerCase()
  return hosts.some(
    (pattern) =>
      pattern === name || (pattern.startsWith("*.") && (name === pattern.slice(2) || name.endsWith(pattern.slice(1)))),
  )
}

const ofTemplate = (networking: Extract<MachineTemplate.Networking, { readonly type: "limited" }>) => [
  ...networking.allowedHosts,
  ...(networking.allowPackageManagers ? packageManagerHosts : []),
]

// oxlint-disable-next-line ren/no-comments -- Every machine reaches Ren's server: a brain pulls from it.
const renServer = Deployment.renUrl.pipe(
  Effect.map((url) => Option.toArray(Option.flatMap(url, hostOf))),
  Effect.orDie,
)

// oxlint-disable-next-line ren/no-comments -- Knows no credentials, no MCP servers and no inference: for a deployment or a test without them.
export const layerNone = Layer.effect(
  Service,
  Effect.gen(function* () {
    const server = yield* renServer
    return Service.of({
      hostsOf: (_workload, networking) =>
        Effect.succeed(
          networking.type === "limited"
            ? Option.some([...new Set([...ofTemplate(networking), ...server])].toSorted())
            : Option.none(),
        ),
    })
  }),
)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const credentials = yield* Credentials.Service
    // oxlint-disable-next-line ren/no-comments -- Stored credentials and the ones Ren mints for the workload, such as its space's drive, as the egress resolves them.
    const sources = yield* CredentialSource.Service
    const profiles = yield* AppProfiles.Service
    const resolve = yield* AppResolve.Service
    // oxlint-disable-next-line ren/no-comments -- Every machine reaches the host of Ren's bundles: start.js downloads Ren's code there.
    const server = [...(yield* renServer), ...Option.toArray((yield* Bundles.Service).host)]
    // oxlint-disable-next-line ren/no-comments -- A brain also reaches the addresses of its model providers, which can differ from Ren's own.
    const models = yield* Models.Service
    const inference = (yield* models.baseUrls).flatMap((url) => Option.toArray(hostOf(url)))
    const ofSpace = Effect.fnUntraced(function* (
      scope: Credentials.Scope,
      networking: Extract<MachineTemplate.Networking, { readonly type: "limited" }>,
    ) {
      const reached = yield* profiles.reachable(scope)
      const candidates = yield* sources.candidates(
        scope,
        reached.map((profile) => profile.id),
      )
      const mcps = networking.allowMcpServers
        ? yield* resolve.forScope(scope).pipe(
            Effect.map((found) =>
              found.catalog.mcps.flatMap((entry) => {
                const url = entry.declaration.transport.type === "remote" ? entry.declaration.transport.url : entry.url
                return url ? Option.toArray(hostOf(url)) : []
              }),
            ),
            Effect.catchTag("Primitive.NotFound", () => Effect.succeed([])),
          )
        : []
      // oxlint-disable-next-line ren/no-comments -- A credential for any host would undo the limit, so only named hosts count, without their ports: the provider keeps a list of names.
      const credentialHosts = candidates
        .flatMap((candidate) => candidate.hosts)
        .filter((host) => host !== Credential.anyHost)
        .map((host) => Credential.hostParts(host).name)
      return [...mcps, ...credentialHosts]
    })
    return Service.of({
      hostsOf: Effect.fn("MachineNetwork.hostsOf")(function* (
        workload: Workload.Info,
        networking: MachineTemplate.Networking,
      ) {
        if (networking.type === "unrestricted") return Option.none()
        const scope = yield* credentials.scopeOf(workload)
        return Option.some(
          [
            ...new Set([
              ...ofTemplate(networking),
              ...server,
              ...(workload.kind === "brain" ? inference : []),
              ...(Option.isSome(scope) ? yield* ofSpace(scope.value, networking) : []),
            ]),
          ].toSorted(),
        )
      }),
    })
  }),
)
