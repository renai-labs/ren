export * as DeviceDrive from "./drive.js"

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import type { CallingBrain } from "@ren/brain-api/ren-api"
import { Database } from "@ren/db/database"
import { Drive } from "@ren/schema/drive"
import type { Auth } from "@ren/schema/auth"
import type { Device } from "@ren/schema/device"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, inArray, isNull, type SQL } from "drizzle-orm"
import { ByteSize, Config, Context, DateTime, Duration, Effect, Layer, Option, Ref, Schema } from "effect"
import { Drives } from "../drives.js"
import { ObjectStorage } from "../object-storage.js"

export class Refused extends Schema.TaggedError<Refused>()("DeviceDrive.Refused", {
  message: Schema.String,
  reason: Schema.Literals(["tooLarge", "driveFull", "notFound", "notAllowed", "changed"]),
}) {}

export interface Upload {
  readonly path: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly basedOn: string | null
}

export interface FileLink {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly expiresAt: DateTime.Utc
  readonly saveAs?: string
}

export type UploadLink =
  | { readonly type: "link"; readonly link: FileLink }
  | { readonly type: "saved"; readonly tag: string; readonly saveAs?: string }

export interface Page {
  readonly files: ReadonlyArray<{ readonly path: string; readonly sizeBytes: number; readonly tag: string }>
  readonly next: string | null
}

export interface Links {
  readonly list: (input: {
    readonly kind: Drive.Kind
    readonly cursor?: string | undefined
  }) => Effect.Effect<Page, Refused | Drives.Unavailable>
  readonly download: (input: {
    readonly kind: Drive.Kind
    readonly path: string
  }) => Effect.Effect<FileLink, Refused | Drives.Unavailable>
  readonly upload: (
    input: Upload & { readonly kind: Drive.Kind },
  ) => Effect.Effect<UploadLink, Refused | Drives.Unavailable>
}

interface Allowed {
  readonly device: string
  readonly root: string
}

type Caller = CallingBrain["Service"]

const chats = Database.Schema.agent_session
const hands = Database.Schema.session_hand
const devices = Database.Schema.device
const shared = Database.Schema.device_space
const spaces = Database.Schema.space
const members = Database.Schema.space_member

// oxlint-disable-next-line ren/no-comments -- The drive for a chat on a person's own device: one link for one file. The device never gets a key of the storage. Each call checks again that the device may still be used by the space.
export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- The chats of these that run on a device which their space can use.
  readonly drivesOf: (sessionIds: ReadonlyArray<Session.ID>) => Effect.Effect<ReadonlyMap<Session.ID, Drive.OnDevice>>
  readonly list: (
    caller: Caller,
    sessionId: Session.ID,
    input: { readonly kind: Drive.Kind; readonly cursor?: string | undefined },
  ) => Effect.Effect<Page, Refused | Drives.Unavailable>
  readonly download: (
    caller: Caller,
    sessionId: Session.ID,
    input: { readonly kind: Drive.Kind; readonly path: string },
  ) => Effect.Effect<FileLink, Refused | Drives.Unavailable>
  readonly upload: (
    caller: Caller,
    sessionId: Session.ID,
    input: Upload & { readonly kind: Drive.Kind },
  ) => Effect.Effect<UploadLink, Refused | Drives.Unavailable>
  // oxlint-disable-next-line ren/no-comments -- For Ren itself, when no chat works on the device.
  readonly linksOf: (deviceId: Device.ID, spaceId: Space.ID) => Links
  readonly remove: (
    caller: Caller,
    sessionId: Session.ID,
    input: { readonly kind: Drive.Kind; readonly path: string; readonly basedOn: string | null },
  ) => Effect.Effect<void, Refused | Drives.Unavailable>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/DeviceDrive") {}

export const pageSize = 1000

const isPath = Schema.is(Drive.Path)

const unquoted = (tag: string | undefined) => (tag ?? "").replaceAll('"', "")

// oxlint-disable-next-line ren/no-comments -- The name of the version from the device, when somebody else changed the same file. The name of the device cannot make a folder of it.
export const conflictName = (path: string, device: string, count: number) => {
  const name = device.replaceAll(/[/\p{C}]|\$\{filename\}/gu, " ").trim() || "a device"
  return Drive.markedPath(path, ` (from ${Drive.shortened(name, 100)}${count > 1 ? ` ${count}` : ""})`)
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const storage = yield* ObjectStorage.Service
    const maxFileBytes = ByteSize.toNumberUnsafe(
      yield* Config.ByteSize("DRIVE_MAX_FILE_SIZE").pipe(Config.withDefault(ByteSize.bytes(Drive.maxFileBytes))),
    )
    const signer = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new S3Client({
            ...storage.client,
            forcePathStyle: Option.isSome(storage.endpoint),
            requestChecksumCalculation: "WHEN_REQUIRED",
          }),
      ),
      (client) => Effect.sync(() => client.destroy()),
    )
    const bucket = storage.bucket

    const send = <A>(run: (signal: AbortSignal) => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (cause) => new Drives.Unavailable({ cause }) })

    const isOwnerInSpace = and(
      eq(members.space_id, spaces.id),
      eq(members.user_id, devices.owner_user_id),
      isNull(members.archived_at),
    )

    // oxlint-disable-next-line ren/no-comments -- The chats with a device that may still be used: it is not removed, its owner shares it with the space, and the owner is still in the space.
    const onDevice = (where: SQL | undefined) =>
      database.db
        .select({ sessionId: chats.id, spaceId: chats.space_id, device: devices.name })
        .from(chats)
        .innerJoin(spaces, and(eq(spaces.id, chats.space_id), isNull(spaces.archived_at)))
        .innerJoin(hands, eq(hands.session_id, chats.id))
        .innerJoin(devices, and(eq(devices.id, hands.device_id), isNull(devices.removed_at)))
        .innerJoin(shared, and(eq(shared.device_id, devices.id), eq(shared.space_id, chats.space_id)))
        .innerJoin(members, isOwnerInSpace)
        .where(where)
        .pipe(Effect.orDie)

    type Allow = (kind: Drive.Kind, access: Drive.Access) => Effect.Effect<Allowed, Refused>

    const allowed = Effect.fnUntraced(function* (
      found: { readonly device: string; readonly organizationId: Auth.OrganizationID; readonly spaceId: Space.ID },
      kind: Drive.Kind,
      access: Drive.Access,
    ) {
      if (access === "write" && Drives.kinds[kind].access === "read")
        return yield* new Refused({
          reason: "notAllowed",
          message: "The drive of the organization is only for reading.",
        })
      return {
        device: found.device,
        root: Drives.prefixOf({
          organizationId: found.organizationId,
          ...(kind === "space" && { spaceId: found.spaceId }),
        }),
      }
    })

    const allowChat =
      (caller: Caller, sessionId: Session.ID): Allow =>
      (kind, access) =>
        Effect.gen(function* () {
          const found = (yield* onDevice(
            and(
              eq(chats.id, sessionId),
              eq(chats.brain_id, caller.brainId),
              eq(chats.space_id, caller.spaceId),
              eq(chats.organization_id, caller.organizationId),
            ),
          )).at(0)
          if (!found)
            return yield* new Refused({
              reason: "notAllowed",
              message: "This chat has no device that this space can use.",
            })
          return yield* allowed({ ...found, organizationId: caller.organizationId }, kind, access)
        })

    const allowDevice =
      (deviceId: Device.ID, spaceId: Space.ID): Allow =>
      (kind, access) =>
        Effect.gen(function* () {
          const found = (yield* database.db
            .select({ device: devices.name, organizationId: spaces.organization_id, spaceId: spaces.id })
            .from(devices)
            .innerJoin(shared, eq(shared.device_id, devices.id))
            .innerJoin(spaces, and(eq(spaces.id, shared.space_id), isNull(spaces.archived_at)))
            .innerJoin(members, isOwnerInSpace)
            .where(and(eq(devices.id, deviceId), eq(spaces.id, spaceId), isNull(devices.removed_at)))
            .pipe(Effect.orDie)).at(0)
          if (!found) return yield* new Refused({ reason: "notAllowed", message: "This space cannot use this device." })
          return yield* allowed(found, kind, access)
        })

    const head = (key: string) =>
      send((signal) =>
        storage.s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal }),
      ).pipe(
        Effect.map((found) => Option.some({ tag: unquoted(found.ETag), sha256: found.Metadata?.["sha256"] })),
        Effect.catchIf(
          (error) => error.cause instanceof S3ServiceException && error.cause.$metadata.httpStatusCode === 404,
          () => Effect.succeedNone,
        ),
      )

    const sign = Effect.fnUntraced(function* (
      command: PutObjectCommand | GetObjectCommand,
      headers: Readonly<Record<string, string>>,
    ) {
      const url = yield* send(() =>
        getSignedUrl(signer, command, {
          expiresIn: Duration.toSeconds(Drives.linkLifetime),
          // oxlint-disable-next-line ren/no-comments -- The storage checks only what is in the signature as a header.
          unhoistableHeaders: new Set(Object.keys(headers)),
        }),
      )
      return { url, headers, expiresAt: DateTime.addDuration(yield* DateTime.now, Drives.linkLifetime) }
    })

    const missing = (path: string) => new Refused({ reason: "notFound", message: `The drive has no file ${path}.` })

    const linksWith = (allow: Allow): Links => ({
      list: Effect.fn("DeviceDrive.list")(function* (input: Parameters<Links["list"]>[0]) {
        const place = yield* allow(input.kind, "read")
        const listed = yield* send((signal) =>
          storage.s3.send(
            new ListObjectsV2Command({
              Bucket: bucket,
              Prefix: place.root,
              MaxKeys: pageSize,
              ...(input.cursor && { ContinuationToken: input.cursor }),
            }),
            { abortSignal: signal },
          ),
        )
        return {
          files: (listed.Contents ?? []).flatMap((object) => {
            const path = object.Key?.slice(place.root.length) ?? ""
            return isPath(path) ? [{ path, sizeBytes: object.Size ?? 0, tag: unquoted(object.ETag) }] : []
          }),
          next: listed.NextContinuationToken ?? null,
        }
      }),
      download: Effect.fn("DeviceDrive.download")(function* (input: Parameters<Links["download"]>[0]) {
        const place = yield* allow(input.kind, "read")
        const key = `${place.root}${input.path}`
        if (Option.isNone(yield* head(key))) return yield* missing(input.path)
        return yield* sign(new GetObjectCommand({ Bucket: bucket, Key: key }), {})
      }),
      upload: Effect.fn("DeviceDrive.upload")(function* (input: Parameters<Links["upload"]>[0]) {
        const place = yield* allow(input.kind, "write")
        if (input.sizeBytes > maxFileBytes)
          return yield* new Refused({
            reason: "tooLarge",
            message: `A file in the drive has at most ${ByteSize.format(ByteSize.bytes(maxFileBytes))}.`,
          })
        const linkTo = (path: string, condition: { readonly IfMatch: string } | { readonly IfNoneMatch: string }) =>
          sign(
            new PutObjectCommand({
              Bucket: bucket,
              Key: `${place.root}${path}`,
              ContentLength: input.sizeBytes,
              Metadata: { sha256: input.sha256 },
              ...condition,
            }),
            {
              "x-amz-meta-sha256": input.sha256,
              ...("IfMatch" in condition
                ? { "if-match": condition.IfMatch }
                : { "if-none-match": condition.IfNoneMatch }),
            },
          )
        const tried = yield* Ref.make(0)
        const current = yield* head(`${place.root}${input.path}`)
        if (Option.isNone(current))
          return { type: "link", link: yield* linkTo(input.path, { IfNoneMatch: "*" }) } as const
        if (current.value.sha256 === input.sha256) return { type: "saved", tag: current.value.tag } as const
        if (current.value.tag === input.basedOn)
          return { type: "link", link: yield* linkTo(input.path, { IfMatch: `"${input.basedOn}"` }) } as const
        const free = yield* Effect.gen(function* () {
          const count = yield* Ref.updateAndGet(tried, (before) => before + 1)
          const name = conflictName(input.path, place.device, count)
          return { name, found: yield* head(`${place.root}${name}`) }
        }).pipe(
          Effect.repeat({
            until: (each) => Option.isNone(each.found) || each.found.value.sha256 === input.sha256,
          }),
        )
        if (Option.isSome(free.found)) return { type: "saved", tag: free.found.value.tag, saveAs: free.name } as const
        return {
          type: "link",
          link: { ...(yield* linkTo(free.name, { IfNoneMatch: "*" })), saveAs: free.name },
        } as const
      }),
    })

    return Service.of({
      drivesOf: Effect.fn("DeviceDrive.drivesOf")(function* (sessionIds) {
        if (sessionIds.length === 0) return new Map<Session.ID, Drive.OnDevice>()
        const found = yield* onDevice(and(inArray(chats.id, [...sessionIds]), eq(hands.state, "current")))
        return new Map(
          found.map((chat) => [
            chat.sessionId,
            {
              spaceId: chat.spaceId,
              drives: (["space", "org"] as const).map((kind) => ({
                kind,
                description: Drives.kinds[kind].description,
                access: Drives.kinds[kind].access,
              })),
            },
          ]),
        )
      }),
      list: (caller, sessionId, input) => linksWith(allowChat(caller, sessionId)).list(input),
      download: (caller, sessionId, input) => linksWith(allowChat(caller, sessionId)).download(input),
      upload: (caller, sessionId, input) => linksWith(allowChat(caller, sessionId)).upload(input),
      linksOf: (deviceId, spaceId) => linksWith(allowDevice(deviceId, spaceId)),
      remove: Effect.fn("DeviceDrive.remove")(function* (caller, sessionId, input) {
        const place = yield* allowChat(caller, sessionId)(input.kind, "write")
        const key = `${place.root}${input.path}`
        const found = yield* head(key)
        if (Option.isNone(found)) return yield* missing(input.path)
        const changed = new Refused({
          reason: "changed",
          message: `Somebody else changed ${input.path} in the drive, so it was not deleted.`,
        })
        if (!input.basedOn)
          return yield* new Refused({
            reason: "changed",
            message: `This device does not know the version of ${input.path} that is in the drive, so it was not deleted.`,
          })
        if (found.value.tag !== input.basedOn) return yield* changed
        // oxlint-disable-next-line ren/no-comments -- The version that Ren just saw. A storage that does not know this condition deletes without it.
        yield* send((signal) =>
          storage.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key, IfMatch: `"${input.basedOn}"` }), {
            abortSignal: signal,
          }),
        ).pipe(
          Effect.catchIf(
            (error) => error.cause instanceof S3ServiceException && error.cause.$metadata.httpStatusCode === 412,
            () => Effect.fail(changed),
          ),
        )
      }),
    })
  }),
).pipe(Layer.provide(ObjectStorage.layer))
