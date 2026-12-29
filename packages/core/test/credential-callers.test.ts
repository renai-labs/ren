import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { SqlClient } from "effect/sql"
import { ConfigProvider, Effect, Layer, Option, Redacted } from "effect"
import { CredentialCallers } from "../src/credential-callers.js"
import { Envelope } from "../src/envelope.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(
  CredentialCallers.layer.pipe(
    Layer.provideMerge(Envelope.layerLocal),
    Layer.provideMerge(Testing.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          ENVELOPE_KEYS: JSON.stringify([
            { id: "local:test", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
          ]),
        }),
      ),
    ),
  ),
)

const brain = Effect.fnUntraced(function* () {
  const owner = yield* Seed.owner()
  const brainId = Brain.ID.create()
  yield* Seed.session({ ...owner, brainId })
  return { organizationId: owner.organizationId, brainId }
})

describe("CredentialCallers", () => {
  it.live("issuance requires an existing machine at the requested generation", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const callers = yield* CredentialCallers.Service
      const owner = yield* Seed.owner()
      const id = yield* Seed.hand(owner.spaceId, yield* Seed.machineTemplate(owner.organizationId))
      const issue = (generation: number) =>
        callers.issue(
          { workload: { kind: "hand", id, generation }, organizationId: owner.organizationId },
          { egressMode: "proxy" },
        )
      yield* issue(1)
      expect((yield* issue(2).pipe(Effect.flip))._tag).toBe("CredentialCallers.Retired")
      yield* sql`update machine set generation = 2 where id = ${id}`
      expect((yield* issue(1).pipe(Effect.flip))._tag).toBe("CredentialCallers.Retired")
      yield* issue(2)
      yield* sql`delete from machine where id = ${id}`
      expect((yield* issue(2).pipe(Effect.flip))._tag).toBe("CredentialCallers.Retired")
    }),
  )

  it.live("a skipped issuance returns no login", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const callers = yield* CredentialCallers.Service
      const seeded = yield* brain()
      const first = {
        workload: { kind: "brain", id: seeded.brainId, generation: 1 },
        organizationId: seeded.organizationId,
      } as const
      yield* callers.issue(first, { egressMode: "proxy" })
      yield* Seed.updateMachine(seeded.brainId, { generation: 2 })
      yield* sql`create function skip_login() returns trigger language plpgsql as $$ begin return null; end $$`
      yield* sql`create trigger skip_login before insert on credential_caller for each row execute function skip_login()`
      const next = { ...first, workload: { ...first.workload, generation: 2 } }
      expect((yield* callers.issue(next, { egressMode: "proxy" }).pipe(Effect.flip))._tag).toBe(
        "CredentialCallers.Retired",
      )
      expect(yield* callers.placement(next)).toEqual(Option.none())
    }),
  )

  it.live("a proxy login verifies as its workload; a wrong password or an unknown login does not", () =>
    Effect.gen(function* () {
      const callers = yield* CredentialCallers.Service
      const seeded = yield* brain()
      const workload = { kind: "brain" as const, id: seeded.brainId, generation: 1 }
      const placement = yield* callers.issue(
        { workload, organizationId: seeded.organizationId },
        { egressMode: "proxy" },
      )
      const verified = yield* callers.verify({
        kind: "ProxyLogin",
        username: placement.username,
        password: placement.password,
      })
      expect(verified).toEqual({ ok: true, caller: { workload, organizationId: seeded.organizationId } })
      const wrong = yield* callers.verify({
        kind: "ProxyLogin",
        username: placement.username,
        password: Redacted.make("not-it"),
      })
      expect(wrong).toEqual({ ok: false, reason: "unknown_workload" })
      expect(yield* callers.verify({ kind: "ProxyLogin", username: "nobody", password: placement.password })).toEqual({
        ok: false,
        reason: "unknown_workload",
      })
      expect(yield* callers.verify({ kind: "Login", username: placement.username })).toEqual({
        ok: true,
        caller: { workload, organizationId: seeded.organizationId },
      })
      expect(yield* callers.verify({ kind: "Login", username: "nobody" })).toEqual({
        ok: false,
        reason: "unknown_workload",
      })
    }),
  )

  it.live("after a replace, the old generation's proofs get generation_retired", () =>
    Effect.gen(function* () {
      const callers = yield* CredentialCallers.Service
      const seeded = yield* brain()
      const caller = (generation: number) => ({
        workload: { kind: "brain" as const, id: seeded.brainId, generation },
        organizationId: seeded.organizationId,
      })
      const old = yield* callers.issue(caller(1), { egressMode: "proxy" })
      yield* Seed.updateMachine(seeded.brainId, { generation: 2 })
      const current = yield* callers.issue(caller(2), { egressMode: "proxy" })
      expect(yield* callers.verify({ kind: "ProxyLogin", username: old.username, password: old.password })).toEqual({
        ok: false,
        reason: "generation_retired",
      })
      expect(
        yield* callers.verify({ kind: "ProxyLogin", username: current.username, password: current.password }),
      ).toEqual({ ok: true, caller: caller(2) })
      const revoked = yield* callers.revoke({ kind: "brain", id: seeded.brainId })
      expect(revoked.logins).toEqual([current.username])
      expect(
        yield* callers.verify({ kind: "ProxyLogin", username: current.username, password: current.password }),
      ).toEqual({ ok: false, reason: "generation_retired" })
    }),
  )

  it.live("a resumed sandbox gets the same proxy login again; a replaced generation has none", () =>
    Effect.gen(function* () {
      const callers = yield* CredentialCallers.Service
      const seeded = yield* brain()
      const caller = (generation: number) => ({
        workload: { kind: "brain" as const, id: seeded.brainId, generation },
        organizationId: seeded.organizationId,
      })
      expect(yield* callers.placement(caller(1))).toEqual(Option.none())
      const issued = yield* callers.issue(caller(1), { egressMode: "split" })
      const again = yield* callers.placement(caller(1))
      if (Option.isNone(again)) return yield* Effect.die(new Error("expected a proxy login"))
      expect(again.value.egressMode).toBe("split")
      expect([again.value.username, Redacted.value(again.value.password)]).toEqual([
        issued.username,
        Redacted.value(issued.password),
      ])
      yield* Seed.updateMachine(seeded.brainId, { generation: 2 })
      yield* callers.issue(caller(2), { egressMode: "proxy" })
      expect(yield* callers.placement(caller(1))).toEqual(Option.none())
    }),
  )
})
