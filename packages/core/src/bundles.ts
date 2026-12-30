export * as Bundles from "./bundles.js"

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { Bundle } from "@ren/schema/bundle"
import { Config, Context, Duration, Effect, Layer, Option, Redacted, Schema } from "effect"
import { MachineProvider } from "./machine-provider.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- The bundles the deploy made current; none for a Ren whose machines run Ren's code from their image or folder.
  readonly current: Effect.Effect<Option.Option<ReadonlyArray<Bundle.Info>>, MachineProvider.Failed>
  readonly legacy: Effect.Effect<Option.Option<ReadonlyArray<Bundle.Info>>, MachineProvider.Failed>
  // oxlint-disable-next-line ren/no-comments -- Links that download the bundles for a short time, with the folder each one unpacks into.
  readonly downloads: (bundles: ReadonlyArray<Bundle.Info>) => Effect.Effect<ReadonlyArray<Bundle.Download>>
  // oxlint-disable-next-line ren/no-comments -- The host the links point to. A machine with a host list must reach it.
  readonly host: Option.Option<string>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Bundles") {}

// oxlint-disable-next-line ren/no-comments -- Longer than an update that downloads every part and is tried again.
const linkLifetime = Duration.hours(1)

export const folder = "bundles/"

// oxlint-disable-next-line ren/no-comments -- Removing a part on rollback changes the release even when every remaining archive is identical.
export const matches = (role: "brain" | "hand", running: Bundle.Versions | null, wanted: Bundle.Versions) =>
  Bundle.needs[role].every((kind) => (running?.[kind] ?? "") === (wanted[kind] ?? ""))

// oxlint-disable-next-line ren/no-comments -- The two processes report their own installed versions. A colocated brain includes the executor's receipt, which must agree on the dependencies and starter.
export const reported = (role: "brain" | "executor", version: string) => {
  const values = version.split("-")
  if (!values.every(Schema.is(Bundle.Version))) return
  if (role === "executor" && ![2, 3].includes(values.length)) return
  if (role === "brain" && ![2, 4, 7].includes(values.length)) return
  const order: ReadonlyArray<Bundle.Kind> =
    role === "brain"
      ? ["brain", "dependencies", "starter", "claude", "executor"]
      : ["executor", "dependencies", "starter"]
  const parts = Bundle.versionsOf(order.map((kind, index) => ({ kind, version: values.at(index) ?? "" })))
  if (values.length === 7 && (parts.dependencies !== values.at(5) || parts.starter !== values.at(6))) return
  return parts
}

const Run = Schema.Int.check(Schema.isGreaterThan(0))

const Current = Schema.Struct({
  partsRun: Schema.optionalKey(Run),
  legacyRun: Schema.optionalKey(Run),
  legacyServer: Schema.optionalKey(Schema.Struct({ revision: Run, sha256: Bundle.Info.fields.sha256 })),
  parts: Schema.optionalKey(
    Schema.Array(Bundle.Info).check(
      Schema.makeFilter((parts) => Bundle.complete(parts, Bundle.kinds) || "Expected each machine part once"),
    ),
  ),
  bundles: Schema.optionalKey(
    Schema.Array(Bundle.Info).check(
      Schema.makeFilter((parts) => Bundle.complete(parts, Bundle.legacy) || "Expected each legacy bundle once"),
    ),
  ),
}).check(
  Schema.makeFilter((stored) => !stored.partsRun || Boolean(stored.parts) || "Missing machine release"),
  Schema.makeFilter((stored) => !stored.legacyRun || Boolean(stored.legacyServer) || "Missing rollback revision"),
  Schema.makeFilter(
    (stored) =>
      !stored.legacyServer ||
      (stored.bundles &&
        new Bun.CryptoHasher("sha256").update(JSON.stringify(stored.bundles)).digest("hex") ===
          stored.legacyServer.sha256) ||
      "Frozen release does not match the rollback revision",
  ),
)

const configured = Config.all({
  bucket: Config.option(Config.String("BUNDLE_BUCKET")),
  region: Config.String("BUNDLE_REGION").pipe(Config.withDefault("us-east-1")),
  endpoint: Config.option(Config.String("BUNDLE_ENDPOINT")),
  accessKeyId: Config.option(Config.String("BUNDLE_ACCESS_KEY_ID")),
  secretAccessKey: Config.option(Config.Redacted("BUNDLE_SECRET_ACCESS_KEY")),
})

// oxlint-disable-next-line ren/no-comments -- The bucket of the bundles, none when this Ren serves no bundles. Without keys, the AWS SDK finds the role.
export const storage = Effect.gen(function* () {
  const config = yield* configured
  if (Option.isNone(config.bucket)) return Option.none()
  const s3 = new S3Client({
    region: config.region,
    forcePathStyle: Option.isSome(config.endpoint),
    ...(Option.isSome(config.endpoint) && { endpoint: config.endpoint.value }),
    ...(Option.isSome(config.accessKeyId) &&
      Option.isSome(config.secretAccessKey) && {
        credentials: {
          accessKeyId: config.accessKeyId.value,
          secretAccessKey: Redacted.value(config.secretAccessKey.value),
        },
      }),
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => s3.destroy()))
  return Option.some({ bucket: config.bucket.value, s3 })
})

export const linkOf = (storage: { readonly bucket: string; readonly s3: S3Client }, key: string) =>
  Effect.promise(() =>
    getSignedUrl(storage.s3, new GetObjectCommand({ Bucket: storage.bucket, Key: `${folder}${key}` }), {
      expiresIn: Duration.toSeconds(linkLifetime),
    }),
  )

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const found = yield* storage
    if (Option.isNone(found))
      return Service.of({
        current: Effect.succeedNone,
        legacy: Effect.succeedNone,
        downloads: () => Effect.succeed([]),
        host: Option.none(),
      })
    const bucket = found.value.bucket
    const s3 = found.value.s3
    const link = (key: string) => linkOf(found.value, key)
    const read = (format: "current" | "legacy") =>
      Effect.tryPromise({
        try: (abortSignal) =>
          s3
            .send(new GetObjectCommand({ Bucket: bucket, Key: `${folder}${Bundle.manifestKey}` }), { abortSignal })
            .then((object) => object.Body?.transformToString() ?? ""),
        catch: (cause) => cause,
      }).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Current))),
        Effect.flatMap((manifest) => {
          // oxlint-disable-next-line ren/no-comments -- The repaired server can run before publication finishes. Only a newer publication lifts a rollback.
          const rolledBack = (manifest.legacyRun ?? 0) > (manifest.partsRun ?? 0)
          // oxlint-disable-next-line ren/no-comments -- Without the old list this deployment never ran an older release, so each of its images takes the current parts.
          const parts =
            format === "legacy" || rolledBack
              ? (manifest.bundles ?? manifest.parts)
              : (manifest.parts ?? manifest.bundles)
          return parts
            ? Effect.succeedSome(parts)
            : Effect.fail(new Error(`No ${format} machine parts in current.json`))
        }),
        Effect.timeout("15 seconds"),
        Effect.mapError(
          () =>
            new MachineProvider.Failed({
              message: `Cannot read a complete ${format} release from bundles/current.json. Check storage and republish the machine downloads.`,
            }),
        ),
        Effect.withSpan("Bundles.current"),
      )
    return Service.of({
      current: read("current"),
      legacy: read("legacy"),
      downloads: Effect.fn("Bundles.downloads")(function* (bundles: ReadonlyArray<Bundle.Info>) {
        return yield* Effect.forEach(bundles, (bundle) =>
          Effect.map(link(Bundle.keyOf(bundle)), (url) => ({
            kind: bundle.kind,
            version: bundle.version,
            sha256: bundle.sha256,
            url,
            tree: Bundle.treeOf(bundles, bundle.kind),
          })),
        )
      }),
      host: Option.some(new URL(yield* link(Bundle.manifestKey)).hostname),
    })
  }),
)
