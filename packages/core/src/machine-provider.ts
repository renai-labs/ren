export * as MachineProvider from "./machine-provider.js"

import { HandClient } from "@ren/hand-api/hand-client"
import { HandApi } from "@ren/hand-api/hand-api"
import type { Packages } from "@ren/schema/packages"
import type { Auth } from "@ren/schema/auth"
import type { Hand } from "@ren/schema/hand"
import type { Machine } from "@ren/schema/machine"
import { ID, Info, Infos, type Offer } from "@ren/schema/machine-provider"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import type { Workload } from "@ren/schema/workload"
import type { Usage } from "@ren/schema/usage"
import { type Array, type DateTime, Duration, Effect, Option, Redacted, Schedule, Schema, Stream, Struct } from "effect"
import { type HttpClient, HttpClientRequest } from "effect/http"

export { ID, Info, Infos, type Offer }

export class InvalidConfig extends Schema.TaggedError<InvalidConfig>()("MachineProvider.InvalidConfig", {
  message: Schema.String,
}) {}

export class Gone extends Schema.TaggedError<Gone>()("MachineProvider.Gone", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- The provider refused the call because the machine is paused. It has all its files, and only a resume wakes it.
export class Paused extends Schema.TaggedError<Paused>()("MachineProvider.Paused", { message: Schema.String }) {}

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

// oxlint-disable-next-line ren/no-comments -- Why a machine says that it cannot start. With `isRelease`, the release is the reason, so the next machine would fail in the same way. Otherwise the reason can pass, such as a storage that did not answer.
export interface BootError {
  readonly reason: string
  readonly isRelease: boolean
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
  readonly machineTemplateId: MachineTemplate.ID
  readonly config: Config
}

// oxlint-disable-next-line ren/no-comments -- The provider owns each image build. Ren keeps the id of a build in progress and asks for its state; it never waits on one.
export type BuildState =
  | { readonly _tag: "Building"; readonly id: string }
  | { readonly _tag: "Ready"; readonly image: string; readonly system?: string | null }
  | { readonly _tag: "Failed"; readonly reason: string }

export interface Images<Config> {
  // oxlint-disable-next-line ren/no-comments -- Starts the image of a template's config. A config built before is Ready at once.
  readonly start: (input: BuildInput<Config>) => Effect.Effect<BuildState, Failed>
  // oxlint-disable-next-line ren/no-comments -- The state of a build that start gave. Failed, the error, means the provider did not answer; Ren asks again.
  readonly status: (id: string) => Effect.Effect<BuildState, Failed>
  // oxlint-disable-next-line ren/no-comments -- The steps that bring a machine made from one config to another in place, or none when only a new machine can.
  readonly stepsBetween: (from: Config, to: Config) => Option.Option<ReadonlyArray<Step>>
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

// oxlint-disable-next-line ren/no-comments -- A machine that Ren makes, resumes and destroys, such as a sandbox or a container.
export interface Managed<Config, Binding> {
  readonly _tag: "Managed"
  readonly create: (input: CreateInput<Config>) => Effect.Effect<Instance<Binding>, Failed | Capacity>
  readonly resume: (
    binding: Binding,
    network: Network,
  ) => Effect.Effect<{ readonly url: string }, Gone | Paused | Failed | Capacity>
  readonly destroy: (binding: Binding) => Effect.Effect<void, Failed>
  // oxlint-disable-next-line ren/no-comments -- Failed means that nobody knows. A state that the provider does not explain is Failed too, never "running" or "gone", because Ren ends a machine on the ground of those two.
  readonly status: (binding: Binding) => Effect.Effect<Status, Failed>
  readonly list: Effect.Effect<ReadonlyArray<Workload.Info & { readonly binding: Binding }>, Failed>
}

// oxlint-disable-next-line ren/no-comments -- A machine that its platform starts at the first call, such as a Durable Object. Ren only computes its address, and erases it when it retires.
export interface OnDemand<Binding> {
  readonly _tag: "OnDemand"
  readonly address: (labels: Labels) => Effect.Effect<Instance<Binding>, Failed>
  readonly erase: (binding: Binding, retired: { readonly nextGeneration: number }) => Effect.Effect<void, Failed>
}

// oxlint-disable-next-line ren/no-comments -- A machine that a person starts and that connects to Ren. Ren never makes or destroys it.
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

// oxlint-disable-next-line ren/no-comments -- The executor on a brain's own machine: where the brain reaches it, where Ren reaches it, and the folder that holds the chats' folders.
export interface OwnHand {
  readonly url: string
  readonly renUrl: string
  readonly root: Hand.Directory
}

export type BrainSupport<Binding> =
  | { readonly _tag: "HasOwnHand"; readonly ownHand: (binding: Binding) => OwnHand }
  | { readonly _tag: "NeedsHand" }

export interface HandSupport {
  // oxlint-disable-next-line ren/no-comments -- The folder where a separate hand keeps one folder per chat.
  readonly root: string
  // oxlint-disable-next-line ren/no-comments -- The hosts its machines answer on, such as `*.e2b.app`: a brain with a host list reaches its hands there.
  readonly hosts: ReadonlyArray<string>
}

// oxlint-disable-next-line ren/no-comments -- A machine that a provider found gone, named by the labels it was made with.
export type Lost = Workload.Info

export type Listed = Workload.Info & { readonly binding: Schema.Json }

export interface MachineUsage {
  readonly id: string
  readonly workload: Workload.Info | Workload.AnyGeneration
  readonly organizationId: Auth.OrganizationID
  readonly spaceId?: Space.ID
  readonly endedAt: DateTime.Utc
  readonly compute: Usage.MachineCompute
  readonly costMicroUsd: number
}

// oxlint-disable-next-line ren/no-comments -- What measures one part of a provider's machines. Its source names its usage rows and holds its reading position, so a part that cannot be read does not keep the others.
export interface Metered {
  readonly _tag: "Metered"
  readonly source: string
  readonly read: (since: Option.Option<DateTime.Utc>) => Effect.Effect<ReadonlyArray<MachineUsage>, Failed>
}

// oxlint-disable-next-line ren/no-comments -- A part for which Ren records no cost, and why. Ren writes it in the log when it starts.
export interface Unmetered {
  readonly _tag: "Unmetered"
  readonly part: string
  readonly reason: string
}

export type Meter = Metered | Unmetered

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

export interface Definition<Config, Binding> {
  readonly id: ID
  readonly title: string
  readonly description: string
  readonly config: Schema.Codec<Config, unknown>
  readonly binding: Schema.Codec<Binding, unknown>
  readonly life: Life<Config, Binding>
  // oxlint-disable-next-line ren/no-comments -- Its machines can run a brain, with its tools on the same machine or not. Without it, they cannot.
  readonly brain?: BrainSupport<Binding>
  // oxlint-disable-next-line ren/no-comments -- Its machines can be a separate hand. Without it, they cannot.
  readonly hand?: HandSupport
  // oxlint-disable-next-line ren/no-comments -- How it can send a machine's traffic through the egress: all of it with a proxy login (E2B BYOP, HTTPS_PROXY locally), or only the requests that need a credential.
  readonly egress: ReadonlyArray<"All" | "CredentialRequests">
  readonly canMount: boolean
  // oxlint-disable-next-line ren/no-comments -- The provider's own image, which a machine without a template runs and a template's image is built on.
  readonly systemImage?: string
  // oxlint-disable-next-line ren/no-comments -- Its hands run the executor in their own image, so Ren gives them no downloads and expects no release of them.
  readonly hasOwnCode?: boolean
  readonly images?: Images<Config>
  readonly keepAlive?: (binding: Binding, duration: Duration.Duration) => Effect.Effect<void, Gone | Paused | Failed>
  // oxlint-disable-next-line ren/no-comments -- Stops a machine that Ren only stores; a resume starts it again with its files. For a provider whose machines do not pause by themselves.
  readonly rest?: (binding: Binding) => Effect.Effect<void, Failed>
  // oxlint-disable-next-line ren/no-comments -- Sends a running machine its new host list. A provider with it can keep a machine to a list of hosts (a template's `limited` networking).
  readonly updateNetwork?: (binding: Binding, network: Network) => Effect.Effect<void, Gone | Paused | Failed>
  // oxlint-disable-next-line ren/no-comments -- Why a machine that does not answer could not start, when it says so.
  readonly bootError?: (binding: Binding) => Effect.Effect<Option.Option<BootError>>
  // oxlint-disable-next-line ren/no-comments -- How a paused machine ended, when it did so by itself after a start since this time. None for one that its provider paused, or that ended before, such as with its computer.
  readonly ended?: (binding: Binding, since: Date) => Effect.Effect<Option.Option<string>, Failed>
  // oxlint-disable-next-line ren/no-comments -- Installs a new release on a hand that cannot update itself, and keeps its files. Without it, the hand is replaced.
  readonly bootstrapHand?: (
    binding: Binding,
    variables: Readonly<Record<string, string>>,
  ) => Effect.Effect<{ readonly url: string }, Failed>
  // oxlint-disable-next-line ren/no-comments -- The newest measurement of the machine. None: the provider knows that it takes none now. Failed: it does not say.
  readonly samples?: (binding: Binding) => Effect.Effect<Option.Option<Sample>, Failed>
  readonly lost?: Stream.Stream<Lost>
  // oxlint-disable-next-line ren/no-comments -- What its machines cost, for each part that Ren pays for. A provider that costs Ren nothing says so.
  readonly usage: Array.NonEmptyReadonlyArray<Meter>
  // oxlint-disable-next-line ren/no-comments -- What its machines cost, for a person to see before one starts. Without it, Ren knows no price.
  readonly prices?: ReadonlyArray<Offer>
}

// oxlint-disable-next-line ren/no-comments -- A definition with its configs and bindings as stored JSON. A part that the provider cannot do stays missing.
export interface Provider extends Omit<Definition<Schema.Json, Schema.Json>, "config" | "binding"> {
  readonly info: Info
  readonly check: (config: unknown) => Effect.Effect<Schema.Json, InvalidConfig>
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

const infoOf = <Config, Binding>(definition: Definition<Config, Binding>): Info => ({
  id: definition.id,
  title: definition.title,
  description: definition.description,
  configSchema: Schema.decodeUnknownSync(Schema.Json)(Schema.toJsonSchemaDocument(definition.config)),
  canLimitHosts: Boolean(definition.updateNetwork),
  canColocate: definition.brain?._tag === "HasOwnHand",
  life: definition.life._tag,
  brain: definition.brain?._tag ?? null,
  isHand: Boolean(definition.hand),
  ...(definition.prices && { prices: definition.prices }),
})

// oxlint-disable-next-line ren/no-comments -- Longer than the time that a provider gives one HTTP request.
const answersWithin = Duration.seconds(90)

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
  const bootError = definition.bootError
  const storedConfig = stored(config, "config")
  const encode = (value: Binding) => Schema.encodeEffect(binding)(value).pipe(Effect.orDie)
  const encodeInstance = (made: Instance<Binding>) =>
    Effect.map(encode(made.binding), (encoded) => ({ binding: encoded, url: made.url }))
  const bound =
    <Rest extends ReadonlyArray<unknown>, A, E>(use: (found: Binding, ...rest: Rest) => Effect.Effect<A, E>) =>
    (value: Schema.Json, ...rest: Rest) =>
      Effect.flatMap(storedBinding(value), (found) => use(found, ...rest))

  // oxlint-disable-next-line ren/no-comments -- A provider that never answers, such as a docker command that hangs, must not hold the stop of a machine or the shutdown of a space.
  const answered = <A, E>(call: Effect.Effect<A, E>) =>
    call.pipe(
      Effect.timeoutOrElse({
        duration: answersWithin,
        orElse: () =>
          Effect.fail(
            new Failed({ message: `${definition.id} gave no answer within ${Duration.format(answersWithin)}` }),
          ),
      }),
    )

  const lifeOf = (life: Life<Config, Binding>): Life<Schema.Json, Schema.Json> => {
    switch (life._tag) {
      case "Managed":
        return {
          _tag: "Managed",
          create: (input) =>
            storedConfig(input.config).pipe(
              Effect.flatMap((decoded) => life.create({ ...input, config: decoded })),
              Effect.flatMap(encodeInstance),
            ),
          resume: bound(life.resume),
          destroy: bound((found) => answered(life.destroy(found))),
          status: bound((found) => answered(life.status(found))),
          list: Effect.flatMap(answered(life.list), (listed) =>
            Effect.forEach(listed, (each) =>
              Effect.map(encode(each.binding), (encoded) => ({ ...each, binding: encoded })),
            ),
          ),
        }
      case "OnDemand":
        return {
          _tag: "OnDemand",
          address: (labels) => Effect.flatMap(life.address(labels), encodeInstance),
          erase: bound(life.erase),
        }
      case "Connected":
        return life
    }
  }

  const brainOf = (brain: BrainSupport<Binding>): BrainSupport<Schema.Json> =>
    brain._tag === "NeedsHand"
      ? brain
      : { _tag: "HasOwnHand", ownHand: (value) => brain.ownHand(Schema.decodeUnknownSync(binding)(value)) }

  const sleepOf = (keepAlive: Definition<Config, Binding>["keepAlive"], rest: Definition<Config, Binding>["rest"]) => ({
    ...(keepAlive && { keepAlive: bound(keepAlive) }),
    ...(rest && { rest: bound(rest) }),
  })

  const imagesOf = (images: Images<Config>): Images<Schema.Json> => ({
    start: (input) =>
      storedConfig(input.config).pipe(Effect.flatMap((decoded) => images.start({ ...input, config: decoded }))),
    status: images.status,
    stepsBetween: (from, to) => {
      const decode = Schema.decodeUnknownOption(config)
      return Option.flatMap(Option.all({ from: decode(from), to: decode(to) }), (found) =>
        images.stepsBetween(found.from, found.to),
      )
    },
  })

  return {
    id: definition.id,
    title: definition.title,
    description: definition.description,
    info: infoOf(definition),
    check: (value) =>
      Schema.decodeUnknownEffect(config)(value).pipe(
        Effect.flatMap(Schema.encodeEffect(config)),
        Effect.mapError((error) => new InvalidConfig({ message: error.message })),
      ),
    life: lifeOf(definition.life),
    egress: definition.egress,
    canMount: definition.canMount,
    ...(definition.brain && { brain: brainOf(definition.brain) }),
    hasOwnCode: Boolean(definition.hasOwnCode),
    ...(definition.images && { images: imagesOf(definition.images) }),
    ...sleepOf(definition.keepAlive, definition.rest),
    ...(definition.updateNetwork && { updateNetwork: bound(definition.updateNetwork) }),
    ...(definition.bootstrapHand && { bootstrapHand: bound(definition.bootstrapHand) }),
    ...(bootError && {
      bootError: (value: Schema.Json) =>
        bound(bootError)(value).pipe(Effect.orElseSucceed(() => Option.none<BootError>())),
    }),
    ...(definition.ended && { ended: bound(definition.ended) }),
    ...(definition.samples && { samples: bound(definition.samples) }),
    ...Struct.pick(definition, ["hand", "systemImage", "lost", "usage"]),
  }
}

// oxlint-disable-next-line ren/no-comments -- The provider as one whose machines Ren makes and destroys, for a caller that does so.
export const managed = (provider: Provider) =>
  provider.life._tag === "Managed"
    ? Effect.succeed({ ...provider, life: provider.life })
    : Effect.die(new Error(`Ren does not manage the machines of ${provider.id}`))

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
  remove: (life: Managed<Schema.Json, Schema.Json>, machine: Listed) => Effect.Effect<unknown, Failed>,
) {
  yield* Effect.forEach(
    providers.flatMap((provider) =>
      provider.life._tag === "Managed" ? [{ id: provider.id, life: provider.life }] : [],
    ),
    (provider) =>
      provider.life.list.pipe(
        Effect.catch((error) =>
          Effect.logWarning(`Cleanup could not list the machines of ${provider.id}`, error).pipe(Effect.as([])),
        ),
        Effect.flatMap((listed) =>
          Effect.forEach(
            listed.filter((each) => each.kind === kind),
            (each) =>
              remove(provider.life, each).pipe(
                Effect.catch((error) => Effect.logWarning(`Cleanup of a machine of ${each.id} failed`, error)),
              ),
            { discard: true },
          ),
        ),
      ),
    { discard: true },
  )
})
