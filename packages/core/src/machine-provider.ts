export * as MachineProvider from "./machine-provider.js"

import { HandClient } from "@ren/hand-api/hand-client"
import { HandApi } from "@ren/hand-api/hand-api"
import type { Packages } from "@ren/schema/packages"
import type { Auth } from "@ren/schema/auth"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import { ID, Info, Infos } from "@ren/schema/machine-provider"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import type { Workload } from "@ren/schema/workload"
import { type DateTime, Duration, Effect, Option, Redacted, Schedule, Schema, Stream } from "effect"
import { type HttpClient, HttpClientRequest } from "effect/http"

export { ID, Info, Infos }

export class InvalidConfig extends Schema.TaggedError<InvalidConfig>()("MachineProvider.InvalidConfig", {
  message: Schema.String,
}) {}

export class Gone extends Schema.TaggedError<Gone>()("MachineProvider.Gone", { message: Schema.String }) {}

export class Failed extends Schema.TaggedError<Failed>()("MachineProvider.Failed", { message: Schema.String }) {}

export class Capacity extends Schema.TaggedError<Capacity>()("MachineProvider.Capacity", {
  message: Schema.String,
  retryAfter: Schema.Duration,
}) {}

export type Status = "running" | "paused" | "gone"

// oxlint-disable-next-line ren/no-comments -- The labels every machine carries. A provider finds the machine an earlier create made by its id and generation, so two creates make one machine.
export interface Labels {
  readonly kind: "brain" | "hand"
  readonly id: string
  readonly generation: number
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
}

export type EgressTraffic =
  | { readonly _tag: "None" }
  | { readonly _tag: "All"; readonly proxy: Proxy }
  | { readonly _tag: "CredentialRequests"; readonly entry: ForwardEntry }

export const noEgressTraffic: EgressTraffic = { _tag: "None" }

export const proxyOf = (traffic: EgressTraffic) =>
  traffic._tag === "All" ? Option.some(traffic.proxy) : Option.none<Proxy>()

// oxlint-disable-next-line ren/no-comments -- Where a machine's traffic may go: through the egress, and to these hosts only (none: to any host). A provider without updateNetwork gets no hosts.
export interface Network {
  readonly egressTraffic: EgressTraffic
  readonly hosts: Option.Option<ReadonlyArray<string>>
}

export const unrestricted: Network = { egressTraffic: noEgressTraffic, hosts: Option.none() }

// oxlint-disable-next-line ren/no-comments -- The provider adds the login to each request to this host, outside the machine.
export interface ForwardEntry {
  readonly url: string
  readonly username: string
  readonly password: Redacted.Redacted
}

export interface CreateInput<Config> {
  readonly labels: Labels
  readonly config: Config
  // oxlint-disable-next-line ren/no-comments -- A template's image; none for the provider's own image.
  readonly image: Option.Option<string>
  readonly bundleFormat?: "current" | "legacy"
  readonly variables: Readonly<Record<string, string>>
  readonly network: Network
}

export type Step = Packages.Step

interface BuildInput<Config> {
  readonly environmentTemplateId: MachineTemplate.ID
  readonly config: Config
}

// oxlint-disable-next-line ren/no-comments -- The provider owns each image build. Ren keeps the id of a build in progress and asks for its state; it never waits on one.
export type BuildState =
  | { readonly _tag: "Building"; readonly id: string }
  | { readonly _tag: "Ready"; readonly image: string; readonly system?: string | null }
  | { readonly _tag: "Failed"; readonly reason: string }

interface Images<Config> {
  // oxlint-disable-next-line ren/no-comments -- Starts the image of a template's config. A config built before is Ready at once.
  readonly start: (input: BuildInput<Config>) => Effect.Effect<BuildState, Failed>
  // oxlint-disable-next-line ren/no-comments -- The state of a build that start gave. Failed, the error, means the provider did not answer; Ren asks again.
  readonly status: (id: string) => Effect.Effect<BuildState, Failed>
}

export interface Instance<Binding> {
  readonly binding: Binding
  readonly url: string
}

export interface Launch extends Schema.Schema.Type<typeof Launch> {}
export const Launch = Schema.Struct({
  image: Schema.NullOr(Schema.NonEmptyString),
  versions: Schema.Record(Schema.String, Schema.String),
  format: Schema.optionalKey(Schema.Literals(["current", "legacy"])),
})

const decodeLaunch = Schema.decodeUnknownOption(Schema.Struct({ launch: Launch }))
export const launchOf = (binding: Schema.Json) => Option.getOrUndefined(decodeLaunch(binding))?.launch

export type Created = Instance<Schema.Json>

export interface Managed<Config, Binding> {
  readonly _tag: "Managed"
  readonly create: (input: CreateInput<Config>) => Effect.Effect<Instance<Binding>, Failed | Capacity>
  readonly resume: (
    binding: Binding,
    network: Network,
  ) => Effect.Effect<{ readonly url: string }, Gone | Failed | Capacity>
  readonly destroy: (binding: Binding) => Effect.Effect<void, Failed>
  readonly status: (binding: Binding) => Effect.Effect<Status, Failed>
  readonly list: Effect.Effect<ReadonlyArray<Workload.Info & { readonly binding: Binding }>, Failed>
}

export interface OnDemand<Binding> {
  readonly _tag: "OnDemand"
  readonly address: (labels: Labels) => Effect.Effect<Instance<Binding>, Failed>
  readonly erase: (binding: Binding, retired: { readonly nextGeneration: number }) => Effect.Effect<void, Failed>
}

export interface Connected {
  readonly _tag: "Connected"
}

export type Life<Config, Binding> = Managed<Config, Binding> | OnDemand<Binding> | Connected

export const phasesOf: Readonly<Record<Life<unknown, unknown>["_tag"], ReadonlyArray<Machine.Phase>>> = {
  Managed: [
    "creating",
    "booting",
    "ready",
    "resuming",
    "updating",
    "waking",
    "replacing",
    "failed",
    "capacity",
    "stopped",
  ],
  OnDemand: ["ready", "replacing", "failed", "stopped"],
  Connected: ["ready", "offline"],
}

export interface Hand {
  readonly url: string
  readonly workspace: Hand.Directory
}

// oxlint-disable-next-line ren/no-comments -- A machine that a provider found gone, named by the labels it was made with.
export type Lost = Workload.Info

export type Listed = Workload.Info & { readonly binding: Schema.Json }

export interface Usage {
  readonly id: string
  readonly sandboxId: string
  readonly workload: Workload.Info
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
  readonly endedAt: DateTime.Utc
  readonly durationMs: number
  readonly vcpuMs: number
  readonly memoryMibMs: number
  readonly costMicroUsd: number
}

export interface Sample {
  readonly at: DateTime.Utc
  readonly memory: number
  readonly disk: number
}

// oxlint-disable-next-line ren/no-comments -- Where the machine's outbound traffic goes, with the proxy login that names its workload, and the egress CA it must trust. The provider gives the login to its platform; the machine never sees it.
export interface Proxy {
  readonly address: string
  readonly username: string
  readonly password: Redacted.Redacted
  readonly ca: Option.Option<string>
}

interface Definition<Config, Binding> {
  readonly id: ID
  readonly title: string
  readonly description: string
  // oxlint-disable-next-line ren/no-comments -- Whether this provider can send a machine's traffic through the egress with a proxy login (E2B BYOP, HTTPS_PROXY locally), which replaces ren:<LABEL> placeholders.
  readonly canEgress: boolean
  // oxlint-disable-next-line ren/no-comments -- Whether the provider can add a machine's login to its requests to the forward entry.
  readonly canForward?: boolean
  readonly canMount: boolean
  // oxlint-disable-next-line ren/no-comments -- The hosts its machines answer on, such as `*.e2b.app`: a brain with a host list reaches its remote hands there.
  readonly machineHosts?: ReadonlyArray<string>
  readonly systemImage?: string
  // oxlint-disable-next-line ren/no-comments -- The folder where a remote hand of this provider keeps one folder per chat.
  readonly workspace?: string
  readonly config: Schema.Codec<Config, unknown>
  readonly binding: Schema.Codec<Binding, unknown>
  readonly create: (
    input: CreateInput<Config>,
  ) => Effect.Effect<{ readonly binding: Binding; readonly url: string }, Failed | Capacity>
  readonly resume: (
    binding: Binding,
    network: Network,
  ) => Effect.Effect<{ readonly url: string }, Gone | Failed | Capacity>
  readonly destroy: (binding: Binding) => Effect.Effect<void, Failed>
  // oxlint-disable-next-line ren/no-comments -- Sends a running machine its new host list. A provider with it can keep a machine to a list of hosts (a template's `limited` networking).
  readonly updateNetwork?: (binding: Binding, network: Network) => Effect.Effect<void, Gone | Failed>
  readonly images?: Images<Config>
  // oxlint-disable-next-line ren/no-comments -- The steps that bring a machine made from one config to another in place, or none when only a new machine can.
  readonly stepsBetween?: (from: Config, to: Config) => Option.Option<ReadonlyArray<Step>>
  readonly keepAlive?: (binding: Binding, duration: Duration.Duration) => Effect.Effect<void, Gone | Failed>
  readonly status?: (binding: Binding) => Effect.Effect<Status, Failed>
  readonly bootError?: (binding: Binding) => Effect.Effect<Option.Option<string>>
  readonly bootstrapHand?: (
    binding: Binding,
    variables: Readonly<Record<string, string>>,
  ) => Effect.Effect<{ readonly url: string }, Failed>
  readonly samples?: (binding: Binding) => Effect.Effect<Option.Option<Sample>, Failed>
  // oxlint-disable-next-line ren/no-comments -- The brain's own machine as its tools' hand. A provider with it can run a brain and its tools on one machine.
  readonly hand?: (binding: Binding) => Hand
  readonly list?: Effect.Effect<ReadonlyArray<Lost & { readonly binding: Binding }>, Failed>
  readonly lost?: Stream.Stream<Lost>
  readonly usage?: (since: Option.Option<DateTime.Utc>) => Effect.Effect<ReadonlyArray<Usage>, Failed>
}

export interface Provider {
  readonly info: Info
  readonly canEgress: boolean
  readonly canForward: boolean
  readonly canMount: boolean
  readonly machineHosts: ReadonlyArray<string>
  readonly systemImage: string | null
  readonly workspace: Option.Option<string>
  readonly check: (config: unknown) => Effect.Effect<Schema.Json, InvalidConfig>
  readonly create: (input: CreateInput<Schema.Json>) => Effect.Effect<Created, Failed | Capacity>
  readonly resume: (
    binding: Schema.Json,
    network: Network,
  ) => Effect.Effect<{ readonly url: string }, Gone | Failed | Capacity>
  readonly destroy: (binding: Schema.Json) => Effect.Effect<void, Failed>
  readonly updateNetwork: Option.Option<(binding: Schema.Json, network: Network) => Effect.Effect<void, Gone | Failed>>
  readonly images: Option.Option<Images<Schema.Json>>
  readonly stepsBetween: (from: Schema.Json, to: Schema.Json) => Option.Option<ReadonlyArray<Step>>
  readonly keepAlive: (binding: Schema.Json, duration: Duration.Duration) => Effect.Effect<void, Gone | Failed>
  readonly status: (binding: Schema.Json) => Effect.Effect<Status, Failed>
  readonly bootError?: (binding: Schema.Json) => Effect.Effect<Option.Option<string>>
  readonly bootstrapHand?: (
    binding: Schema.Json,
    variables: Readonly<Record<string, string>>,
  ) => Effect.Effect<{ readonly url: string }, Failed>
  readonly samples: Option.Option<(binding: Schema.Json) => Effect.Effect<Option.Option<Sample>, Failed>>
  readonly hand: Option.Option<(binding: Schema.Json) => Effect.Effect<Hand, Failed>>
  readonly list: Effect.Effect<ReadonlyArray<Listed>, Failed>
  readonly lost: Stream.Stream<Lost>
  readonly usage: (since: Option.Option<DateTime.Utc>) => Effect.Effect<ReadonlyArray<Usage>, Failed>
}

export interface Registry {
  readonly providers: ReadonlyArray<Provider>
  readonly get: (id: string) => Option.Option<Provider>
}

export const registry = <E, R>(providers: ReadonlyArray<Effect.Effect<Provider, E, R>>) =>
  Effect.gen(function* () {
    const all = yield* Effect.all(providers)
    const ids = all.map((provider) => provider.info.id)
    if (new Set(ids).size !== ids.length)
      return yield* Effect.die(new Error(`Two providers share an id: ${ids.join(", ")}`))
    return {
      providers: all,
      get: (id: string) => Option.fromNullishOr(all.find((provider) => provider.info.id === id)),
    } satisfies Registry
  })

export const make = <Config, Binding>(definition: Definition<Config, Binding>): Provider => {
  const config = Schema.toCodecJson(definition.config)
  const binding = Schema.toCodecJson(definition.binding)
  const stored =
    <A>(schema: Schema.Codec<A, Schema.Json>, name: string) =>
    (value: Schema.Json) =>
      Schema.decodeUnknownEffect(schema)(value).pipe(
        Effect.mapError((error) => new Failed({ message: `${definition.id} ${name}: ${error.message}` })),
      )
  const storedBinding = stored(binding, "binding")
  const bootstrapHand = definition.bootstrapHand
  const storedConfig = stored(config, "config")
  const encode = (value: Binding) => Schema.encodeEffect(binding)(value).pipe(Effect.orDie)
  return {
    info: {
      id: definition.id,
      title: definition.title,
      description: definition.description,
      configSchema: Schema.decodeUnknownSync(Schema.Json)(Schema.toJsonSchemaDocument(definition.config)),
      canLimitHosts: Boolean(definition.updateNetwork),
      canColocate: Boolean(definition.hand),
    },
    canEgress: definition.canEgress,
    canForward: definition.canForward ?? false,
    canMount: definition.canMount,
    machineHosts: definition.machineHosts ?? [],
    systemImage: definition.systemImage ?? null,
    workspace: Option.fromUndefinedOr(definition.workspace),
    check: (value) =>
      Schema.decodeUnknownEffect(config)(value).pipe(
        Effect.flatMap(Schema.encodeEffect(config)),
        Effect.mapError((error) => new InvalidConfig({ message: error.message })),
      ),
    create: (input) =>
      storedConfig(input.config).pipe(
        Effect.flatMap((decoded) => definition.create({ ...input, config: decoded })),
        Effect.flatMap((created) =>
          Effect.map(encode(created.binding), (encoded) => ({
            binding: encoded,
            url: created.url,
          })),
        ),
      ),
    resume: (value, network) => storedBinding(value).pipe(Effect.flatMap((found) => definition.resume(found, network))),
    ...(bootstrapHand && {
      bootstrapHand: (value: Schema.Json, variables: Readonly<Record<string, string>>) =>
        storedBinding(value).pipe(Effect.flatMap((found) => bootstrapHand(found, variables))),
    }),
    ...(definition.bootError && {
      bootError: (value: Schema.Json) =>
        storedBinding(value).pipe(
          Effect.flatMap((binding) => definition.bootError?.(binding) ?? Effect.succeedNone),
          Effect.orElseSucceed(() => Option.none<string>()),
        ),
    }),
    destroy: (value) => storedBinding(value).pipe(Effect.flatMap(definition.destroy)),
    updateNetwork: Option.map(
      Option.fromUndefinedOr(definition.updateNetwork),
      (updateNetwork) => (value: Schema.Json, network: Network) =>
        storedBinding(value).pipe(Effect.flatMap((found) => updateNetwork(found, network))),
    ),
    stepsBetween: (from, to) => {
      const decode = Schema.decodeUnknownOption(config)
      return Option.flatMap(
        Option.all({ from: decode(from), to: decode(to), steps: Option.fromUndefinedOr(definition.stepsBetween) }),
        (found) => found.steps(found.from, found.to),
      )
    },
    images: Option.map(Option.fromUndefinedOr(definition.images), (images) => ({
      start: (input: BuildInput<Schema.Json>) =>
        storedConfig(input.config).pipe(Effect.flatMap((decoded) => images.start({ ...input, config: decoded }))),
      status: images.status,
    })),
    keepAlive: (value, duration) =>
      Option.match(Option.fromUndefinedOr(definition.keepAlive), {
        onNone: () => Effect.void,
        onSome: (keepAlive) => storedBinding(value).pipe(Effect.flatMap((found) => keepAlive(found, duration))),
      }),
    status: (value) =>
      Option.match(Option.fromUndefinedOr(definition.status), {
        onNone: () => Effect.fail(new Failed({ message: `${definition.id} reports no status` })),
        onSome: (status) => storedBinding(value).pipe(Effect.flatMap(status)),
      }),
    samples: Option.map(
      Option.fromUndefinedOr(definition.samples),
      (samples) => (value: Schema.Json) => storedBinding(value).pipe(Effect.flatMap(samples)),
    ),
    hand: Option.map(
      Option.fromUndefinedOr(definition.hand),
      (hand) => (value: Schema.Json) => storedBinding(value).pipe(Effect.map(hand)),
    ),
    list: Option.match(Option.fromUndefinedOr(definition.list), {
      onNone: () => Effect.succeed([]),
      onSome: (list) =>
        Effect.flatMap(list, (listed) =>
          Effect.forEach(listed, (each) =>
            Effect.map(encode(each.binding), (encoded) => ({ ...each, binding: encoded })),
          ),
        ),
    }),
    lost: definition.lost ?? Stream.empty,
    usage: definition.usage ?? (() => Effect.succeed([])),
  }
}

const executorAnswersWithin = Duration.seconds(1)

const executorAskedEvery = Duration.millis(200)

// oxlint-disable-next-line ren/no-comments -- The executor answers an unsigned call itself, with 401. A 5xx comes from in front of it: E2B's edge answers 502 for a sandbox or a port that is not there.
export const executorAnswers = (http: HttpClient.HttpClient, url: URL) =>
  http
    .execute(HttpClientRequest.post(HandClient.rpcUrl(url)))
    .pipe(
      Effect.flatMap((response) =>
        response.status === 401
          ? response.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(HandApi.UnauthorizedError)), Effect.asVoid)
          : Effect.fail(new Error(`The executor answered ${response.status}`)),
      ),
    )

export const waitForExecutor = (http: HttpClient.HttpClient, url: URL, within: Duration.Duration) =>
  executorAnswers(http, url).pipe(
    Effect.timeout(executorAnswersWithin),
    Effect.retry({ schedule: Schedule.spaced(executorAskedEvery) }),
    Effect.timeout(within),
    Effect.mapError(
      () => new Failed({ message: `The executor at ${url} did not answer within ${Duration.format(within)}` }),
    ),
  )

const caVariables = [
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "NODE_EXTRA_CA_CERTS",
  "CURL_CA_BUNDLE",
  "GIT_SSL_CAINFO",
  "AWS_CA_BUNDLE",
] as const

// oxlint-disable-next-line ren/no-comments -- For a host where the workload itself names the proxy (local development): every client reads HTTPS_PROXY or HTTP_PROXY; traffic to the brain's own hand and server stays local; every CA variable names the egress CA.
export const proxyEnv = (proxy: Proxy, caPath: string): Readonly<Record<string, string>> => {
  const url = `http://${encodeURIComponent(proxy.username)}:${encodeURIComponent(Redacted.value(proxy.password))}@${proxy.address}`
  return {
    HTTPS_PROXY: url,
    HTTP_PROXY: url,
    https_proxy: url,
    http_proxy: url,
    NO_PROXY: "localhost,127.0.0.1,0.0.0.0,::1",
    no_proxy: "localhost,127.0.0.1,0.0.0.0,::1",
    ...(Option.isSome(proxy.ca) ? Object.fromEntries(caVariables.map((name) => [name, caPath])) : {}),
  }
}

// oxlint-disable-next-line ren/no-comments -- Daily: destroys each machine of this kind that no row knows at its generation: a row that is gone or replaced, or a create that half worked. A provider that cannot list is skipped and logged.
export const destroyStray = Effect.fnUntraced(function* (
  providers: ReadonlyArray<Provider>,
  kind: Labels["kind"],
  knownGenerations: (ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyMap<string, number>>,
) {
  const listed = (yield* Effect.forEach(providers, (provider) =>
    provider.list.pipe(
      Effect.map((all) => all.flatMap((each) => (each.kind === kind ? [{ ...each, provider }] : []))),
      Effect.catch((error) =>
        Effect.logWarning(`Cleanup could not list the machines of ${provider.info.id}`, error).pipe(Effect.as([])),
      ),
    ),
  )).flat()
  const known = yield* knownGenerations(listed.map((each) => each.id))
  yield* Effect.forEach(
    listed.filter((each) => known.get(each.id) !== each.generation),
    (each) =>
      each.provider
        .destroy(each.binding)
        .pipe(Effect.catch((error) => Effect.logWarning(`Cleanup of a machine of ${each.id} failed`, error))),
    { discard: true },
  )
})
