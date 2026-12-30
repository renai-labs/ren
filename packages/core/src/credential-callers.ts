export * as CredentialCallers from "./credential-callers.js"

import { Database } from "@ren/db/database"
import { HandToken } from "@ren/hand-api/hand-token"
import { Auth } from "@ren/schema/auth"
import { Workload } from "@ren/schema/workload"
import { Machine } from "@ren/schema/machine"
import { MachineRows } from "./machine-rows.js"
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { Random } from "@ren/util/random"
import { Envelope } from "./envelope.js"

// oxlint-disable-next-line ren/no-comments -- A generation keeps the mode it got first.
export type EgressMode = "proxy" | "split"

export interface Caller {
  readonly workload: Workload.Info
  readonly organizationId: Auth.OrganizationID
}

export interface Placement {
  readonly username: string
  readonly password: Redacted.Redacted
  readonly egressMode: EgressMode
}

// oxlint-disable-next-line ren/no-comments -- `Login` is a proxy login that the egress already checked with `ProxyLogin` when the connection opened; the password is not sent again (iron-proxy fork change 2). Only Ren's own egress may send it.
export type Proof =
  | { readonly kind: "ProxyLogin"; readonly username: string; readonly password: Redacted.Redacted }
  | { readonly kind: "Login"; readonly username: string }

export type Verified =
  | { readonly ok: true; readonly caller: Caller }
  | { readonly ok: false; readonly reason: "unknown_workload" | "generation_retired" }

export class Retired extends Schema.TaggedError<Retired>()("CredentialCallers.Retired", {}) {}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- `replaced` holds the logins of older generations that nobody revoked yet, such as when Ren stopped after a replace. The egress still has to forget them.
  readonly issue: (
    caller: Caller,
    options: { readonly egressMode: EgressMode },
  ) => Effect.Effect<Placement & { readonly replaced: ReadonlyArray<string> }, Retired>
  readonly verify: (proof: Proof) => Effect.Effect<Verified>
  readonly placement: (caller: Caller) => Effect.Effect<Option.Option<Placement>>
  readonly revoke: (workload: {
    readonly kind: Workload.Kind
    readonly id: string
    readonly generation?: number
  }) => Effect.Effect<{ readonly logins: ReadonlyArray<string> }>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/CredentialCallers") {}

const table = Database.Schema.credential_caller

const hash = (password: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(password))).pipe(
    Effect.map((digest) => Buffer.from(digest).toString("hex")),
  )

// oxlint-disable-next-line ren/no-comments -- One row per workload and generation. The generation of the machine decides whether a login still counts, so the transaction that raises it retires the old login too, also when an older server raises it. `revoked_at` says that the egress was told.
const machine = Database.Schema.machine
const machineOf = (caller: Caller) =>
  and(
    eq(machine.organization_id, caller.organizationId),
    eq(machine.kind, caller.workload.kind),
    eq(machine.generation, caller.workload.generation),
    caller.workload.kind === "brain"
      ? eq(machine.id, Machine.ofBrain(caller.workload.id))
      : MachineRows.isWorkload(caller.workload.id),
  )

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const envelope = yield* Envelope.Service
    const contextOf = (caller: Caller): Envelope.Context => ({
      organizationId: caller.organizationId,
      kind: "credential_caller",
      id: Workload.key(caller.workload),
    })
    const decodeWorkload = Schema.decodeUnknownOption(Workload.Info)

    return Service.of({
      issue: Effect.fn("CredentialCallers.issue")(function* (
        caller: Caller,
        options: { readonly egressMode: EgressMode },
      ) {
        const login = { username: `ren-${Random.token(12)}`, password: Random.token(32) }
        const passwordHash = yield* hash(login.password)
        // oxlint-disable-next-line ren/no-comments -- The provider needs the login again on every resume and network update; Ren keeps it sealed, and checks proofs against the hash.
        const passwordSealed = yield* envelope.seal(Redacted.make(login.password), contextOf(caller)).pipe(Effect.orDie)
        const replaced = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            // oxlint-disable-next-line ren/no-comments -- The lock orders this with the replace of the machine: a late create cannot bring back the login of a retired generation.
            const found = yield* transaction
              .select({ id: machine.id })
              .from(machine)
              .where(machineOf(caller))
              .for("share")
            if (found.length === 0) return yield* new Retired()
            // oxlint-disable-next-line ren/no-comments -- A hand from before the machine table had its earlier logins under its old id. A brain has none there.
            const older = yield* transaction
              .update(table)
              .set({ revoked_at: sql`now()` })
              .where(
                and(
                  eq(table.workload_kind, caller.workload.kind),
                  inArray(table.workload_id, [caller.workload.id, ...found.map((row) => HandToken.oldId(row.id))]),
                  lt(table.generation, caller.workload.generation),
                  isNull(table.revoked_at),
                ),
              )
              .returning({ username: table.username })
            yield* transaction
              .insert(table)
              .values({
                workload_kind: caller.workload.kind,
                workload_id: caller.workload.id,
                generation: caller.workload.generation,
                organization_id: caller.organizationId,
                proof_kind: "ProxyLogin",
                username: login.username,
                password_hash: passwordHash,
                password_sealed: passwordSealed,
                egress_mode: options.egressMode,
              })
              .onConflictDoUpdate({
                target: [table.workload_kind, table.workload_id, table.generation],
                set: {
                  proof_kind: "ProxyLogin",
                  username: login.username,
                  password_hash: passwordHash,
                  password_sealed: passwordSealed,
                  egress_mode: options.egressMode,
                  revoked_at: null,
                },
              })
            return older.flatMap((row) => (row.username ? [row.username] : []))
          }),
        )
        return {
          username: login.username,
          password: Redacted.make(login.password),
          egressMode: options.egressMode,
          replaced,
        }
      }),

      verify: Effect.fn("CredentialCallers.verify")(function* (proof: Proof) {
        const unknown = { ok: false, reason: "unknown_workload" } as const
        const rows = yield* database.db
          .select()
          .from(table)
          .where(eq(table.username, proof.username))
          .pipe(Effect.orDie)
        const row = rows.at(0)
        if (!row) return unknown
        if (proof.kind === "ProxyLogin" && row.password_hash !== (yield* hash(Redacted.value(proof.password))))
          return unknown
        const workload = decodeWorkload({ kind: row.workload_kind, id: row.workload_id, generation: row.generation })
        if (Option.isNone(workload)) return unknown
        const caller = { workload: workload.value, organizationId: row.organization_id }
        const current = yield* database.db
          .select({ id: machine.id })
          .from(machine)
          .where(machineOf(caller))
          .pipe(Effect.orDie)
        if (row.revoked_at || current.length === 0) return { ok: false, reason: "generation_retired" } as const
        return { ok: true, caller } as const
      }),

      placement: Effect.fn("CredentialCallers.placement")(function* (caller: Caller) {
        const rows = yield* database.db
          .select()
          .from(table)
          .where(
            and(
              eq(table.workload_kind, caller.workload.kind),
              eq(table.workload_id, caller.workload.id),
              eq(table.generation, caller.workload.generation),
              isNull(table.revoked_at),
            ),
          )
          .pipe(Effect.orDie)
        const row = rows.at(0)
        if (!row?.username || !row.password_sealed) return Option.none()
        const password = yield* envelope.open(row.password_sealed, contextOf(caller)).pipe(Effect.orDie)
        return Option.some<Placement>({ username: row.username, password, egressMode: row.egress_mode })
      }),

      revoke: Effect.fn("CredentialCallers.revoke")(function* (workload) {
        const rows = yield* database.db
          .update(table)
          .set({ revoked_at: sql`coalesce(${table.revoked_at}, clock_timestamp())`, address: null })
          .where(
            and(
              eq(table.workload_kind, workload.kind),
              eq(table.workload_id, workload.id),
              workload.generation ? eq(table.generation, workload.generation) : isNull(table.revoked_at),
            ),
          )
          .returning({ username: table.username })
          .pipe(Effect.orDie)
        return { logins: rows.flatMap((row) => (row.username ? [row.username] : [])) }
      }),
    })
  }),
)
