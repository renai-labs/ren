export * as BoatClient from "./boat-client.js"

import { Config, DateTime, Duration, Effect, Option, Redacted, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

export class Failed extends Schema.TaggedError<Failed>()("BoatClient.Failed", {
  message: Schema.String,
  status: Schema.Int,
  code: Schema.String,
  retryAfter: Schema.optionalKey(Schema.Duration),
}) {}

export const Size = Schema.Literals(["small", "default", "large", "xlarge"])
export type Size = typeof Size.Type

const Text = Schema.optionalKey(Schema.NullOr(Schema.String))

const Sandbox = Schema.Struct({
  id: Schema.NonEmptyString,
  state: Schema.String,
  error: Text,
  labels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  subdomain: Text,
  snapshotAvailable: Schema.optionalKey(Schema.Boolean),
  dataExpiredAt: Text,
  setupStatus: Schema.optionalKey(Schema.NullOr(Schema.Literals(["pending", "running", "done", "failed"]))),
  setupError: Text,
})
export type Sandbox = typeof Sandbox.Type

const Port = Schema.Struct({ port: Schema.Int, url: Schema.optionalKey(Schema.String), message: Text })

const Created = Schema.Struct({ sandbox: Sandbox, hostedPorts: Schema.optionalKey(Schema.Array(Port)) })

const Found = Schema.Struct({ sandbox: Sandbox })

const Listed = Schema.Struct({
  sandboxes: Schema.Array(Sandbox),
  pageInfo: Schema.optionalKey(Schema.Struct({ nextCursor: Schema.NullOr(Schema.String), hasMore: Schema.Boolean })),
})

const Hosted = Schema.Struct({ url: Schema.NonEmptyString })

const File = Schema.Struct({ content: Schema.String })

const Snapshot = Schema.Struct({
  status: Schema.Literals(["saving", "ready", "failed"]),
  sourceSandboxId: Schema.String,
  error: Text,
})

const Amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

const Rate = Schema.Finite.check(Schema.isGreaterThan(0))

const Usage = Schema.Struct({
  sandboxType: Size,
  billingMultiplier: Rate,
  seconds: Amount,
  dollars: Amount,
  secondsPerDollar: Rate,
  labels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})

const UsageByLabel = Schema.Struct({
  groups: Schema.Array(Schema.Struct({ value: Schema.NullOr(Schema.String), seconds: Amount, dollars: Amount })),
  hasMore: Schema.Boolean,
})

const Period = Schema.Struct({
  start: Schema.DateTimeUtcFromString,
  end: Schema.NullOr(Schema.DateTimeUtcFromString),
})
export type Period = typeof Period.Type

const Periods = Schema.Struct({ periods: Schema.Array(Period), hasMore: Schema.Boolean })

const Refusal = Schema.fromJsonString(
  Schema.Struct({
    code: Schema.String,
    message: Schema.String,
    retryAfterSeconds: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
    retryAfter: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  }),
)

export interface CreateRequest {
  readonly type: Size
  readonly ttlSeconds: number
  readonly noEnv: true
  readonly labels: Readonly<Record<string, string>>
  readonly files: ReadonlyArray<{ readonly path: string; readonly content: string }>
  readonly from?: string
  readonly setupScript?: string
  readonly hostedPorts?: ReadonlyArray<{ readonly port: number; readonly public: true }>
}

const windowOf = (since: DateTime.Utc, until: DateTime.Utc) => ({
  since: DateTime.formatIso(since),
  until: DateTime.formatIso(until),
})

const canAskAgain = (error: Failed) =>
  error.code === "no_answer" || error.code === "idempotency_in_progress" || [500, 502, 504].includes(error.status)

export const orNone = <A, R>(call: Effect.Effect<A, Failed, R>) =>
  call.pipe(
    Effect.map(Option.some),
    Effect.catchIf(
      (error) => error.status === 404,
      () => Effect.succeedNone,
    ),
  )

export const make = Effect.gen(function* () {
  const config = yield* Config.all({
    key: Config.Redacted("BOAT_API_KEY"),
    api: Config.String("BOAT_API_URL").pipe(Config.withDefault("https://boat.dev/api/v1")),
  })
  const http = yield* HttpClient.HttpClient
  const api = http.pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.prependUrl(config.api),
        HttpClientRequest.setHeader("authorization", `Bearer ${Redacted.value(config.key)}`),
      ),
    ),
  )

  const refused = Effect.fnUntraced(function* (operation: string, response: HttpClientResponse.HttpClientResponse) {
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""))
    const said = Schema.decodeUnknownOption(Refusal)(text)
    const code = Option.match(said, { onNone: () => "unknown", onSome: (found) => found.code })
    const message = Option.match(said, { onNone: () => text.slice(0, 300), onSome: (found) => found.message })
    const seconds = Option.firstSomeOf([
      Option.flatMap(said, (found) => Option.fromNullishOr(found.retryAfterSeconds ?? found.retryAfter)),
      Schema.decodeUnknownOption(Schema.FiniteFromString)(response.headers["retry-after"]),
    ])
    return yield* new Failed({
      message: `Boat ${operation} answered ${response.status} ${code}: ${message}${response.status === 401 ? " Check BOAT_API_KEY." : ""}`,
      status: response.status,
      code,
      ...Option.match(seconds, {
        onNone: () => ({}),
        onSome: (found) => ({ retryAfter: Duration.seconds(Math.max(1, found)) }),
      }),
    })
  })

  const send = (operation: string, request: HttpClientRequest.HttpClientRequest) =>
    api.execute(request).pipe(
      Effect.timeout("90 seconds"),
      Effect.mapError(
        (error) => new Failed({ message: `Boat ${operation}: ${error.message}`, status: 0, code: "no_answer" }),
      ),
      Effect.filterOrElse(
        (response) => response.status >= 200 && response.status < 300,
        (response) => refused(operation, response),
      ),
    )

  const ask = <A>(operation: string, schema: Schema.Codec<A, unknown>, request: HttpClientRequest.HttpClientRequest) =>
    send(operation, request).pipe(
      Effect.flatMap((response) =>
        HttpClientResponse.schemaBodyJson(schema)(response).pipe(
          Effect.mapError(
            (error) =>
              new Failed({
                message: `Boat ${operation} gave an answer that Ren cannot read: ${error.message}`,
                status: response.status,
                code: "unreadable_answer",
              }),
          ),
        ),
      ),
    )

  const list = (label: string, cursor?: string): Effect.Effect<ReadonlyArray<Sandbox>, Failed> =>
    ask(
      "list",
      Listed,
      HttpClientRequest.get("/sandboxes").pipe(
        HttpClientRequest.setUrlParams({ label, limit: 200, ...(cursor && { cursor }) }),
      ),
    ).pipe(
      Effect.flatMap((page) =>
        page.pageInfo?.hasMore && page.pageInfo.nextCursor
          ? Effect.map(list(label, page.pageInfo.nextCursor), (rest) => [...page.sandboxes, ...rest])
          : Effect.succeed(page.sandboxes),
      ),
    )

  const periods = (
    id: string,
    since: DateTime.Utc,
    until: DateTime.Utc,
  ): Effect.Effect<ReadonlyArray<Period>, Failed> =>
    ask(
      "periods",
      Periods,
      HttpClientRequest.get(`/sandboxes/${id}/periods`).pipe(
        HttpClientRequest.setUrlParams({ ...windowOf(since, until), limit: 500 }),
      ),
    ).pipe(
      Effect.flatMap((page) => {
        const oldest = page.periods.at(-1)
        return page.hasMore && oldest
          ? Effect.map(periods(id, since, oldest.start), (rest) => [...page.periods, ...rest])
          : Effect.succeed(page.periods)
      }),
    )

  return {
    create: (body: CreateRequest) =>
      ask(
        "create",
        Created,
        HttpClientRequest.post("/sandboxes").pipe(
          HttpClientRequest.setHeader("idempotency-key", crypto.randomUUID()),
          HttpClientRequest.bodyJsonUnsafe(body),
        ),
      ).pipe(Effect.retry({ while: canAskAgain, times: 3, schedule: Schedule.spaced("2 seconds") })),
    get: (id: string) =>
      ask("info", Found, HttpClientRequest.get(`/sandboxes/${id}`)).pipe(
        Effect.map((found) => found.sandbox),
        orNone,
      ),
    list,
    update: (
      id: string,
      body:
        | { readonly labels: Readonly<Record<string, string>> }
        | { readonly ttlSeconds: number; readonly extendOnly: true },
    ) =>
      ask(
        "update",
        Found,
        HttpClientRequest.patch(`/sandboxes/${id}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
      ).pipe(Effect.map((found) => found.sandbox)),
    resume: (id: string, ttlSeconds: number) =>
      send(
        "resume",
        HttpClientRequest.post(`/sandboxes/${id}/resume`).pipe(HttpClientRequest.bodyJsonUnsafe({ ttlSeconds })),
      ).pipe(Effect.asVoid),
    remove: (id: string) =>
      send(
        "delete",
        HttpClientRequest.delete(`/sandboxes/${id}`).pipe(HttpClientRequest.setHeader("x-ascii-confirm-delete", id)),
      ).pipe(orNone, Effect.asVoid),
    host: (id: string, port: number) =>
      ask(
        "host",
        Hosted,
        HttpClientRequest.post(`/sandboxes/${id}/host`).pipe(HttpClientRequest.bodyJsonUnsafe({ port, public: true })),
      ).pipe(Effect.map((hosted) => hosted.url)),
    readFile: (id: string, path: string) =>
      ask(
        "read file",
        File,
        HttpClientRequest.get(`/sandboxes/${id}/files`).pipe(HttpClientRequest.setUrlParams({ path })),
      ).pipe(Effect.map((file) => file.content)),
    snapshot: (name: string) =>
      ask("snapshot", Schema.Struct({ snapshot: Snapshot }), HttpClientRequest.get(`/saved-snapshots/${name}`)).pipe(
        Effect.map((found) => found.snapshot),
        orNone,
      ),
    save: (id: string, name: string) =>
      send(
        "save snapshot",
        HttpClientRequest.post("/saved-snapshots").pipe(HttpClientRequest.bodyJsonUnsafe({ sandboxId: id, name })),
      ).pipe(
        Effect.asVoid,
        Effect.catchIf(
          (error) => error.code === "save_in_progress",
          () => Effect.void,
        ),
      ),
    usage: (id: string, since: DateTime.Utc, until: DateTime.Utc) =>
      ask(
        "usage",
        Usage,
        HttpClientRequest.get(`/sandboxes/${id}/usage`).pipe(
          HttpClientRequest.setUrlParams({ ...windowOf(since, until), include: "labels" }),
        ),
      ),
    usageByLabel: (label: string, since: DateTime.Utc, until: DateTime.Utc) =>
      ask(
        "usage by label",
        UsageByLabel,
        HttpClientRequest.get("/usage").pipe(
          HttpClientRequest.setUrlParams({ groupBy: `label:${label}`, ...windowOf(since, until) }),
        ),
      ),
    periods,
  }
})

export type Client = Effect.Success<typeof make>
