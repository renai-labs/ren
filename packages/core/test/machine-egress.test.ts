import { afterAll, describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { SqlClient } from "effect/sql"
import { Signature } from "@ren/schema/signature"
import { ConfigProvider, Context, Effect, Exit, Layer, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { CredentialCallers } from "../src/credential-callers.js"
import { EgressControl } from "../src/egress-control.js"
import { Envelope } from "../src/envelope.js"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineEgress } from "../src/machine-egress.js"
import { Signer } from "../src/signer.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const invalidations: Array<unknown> = []
const egress = Bun.serve({
  port: 0,
  fetch: async (request) => {
    invalidations.push(await request.json())
    return new Response(null, { status: 204 })
  },
})
afterAll(() => egress.stop(true))

const key = await Effect.runPromise(Signature.generate("brain"))

const config = (options: { readonly envelope: boolean; readonly forward?: boolean }) =>
  ConfigProvider.layer(
    ConfigProvider.fromUnknown({
      ...(options.forward && { EGRESS_FORWARD_URL: "https://egress.example.com:8443" }),
      ...(options.envelope && {
        ENVELOPE_KEYS: JSON.stringify([
          { id: "local:test", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
        ]),
      }),
      BRAIN_KEYS: JSON.stringify([
        { id: key.privateKey.id, key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.privateKey.key) },
      ]),
      EGRESS_PROXY_ADDRESS: "egress.example.com:1080",
      EGRESS_CONTROL_URLS: `http://127.0.0.1:${egress.port}`,
    }),
  )

const layer = (options: Parameters<typeof config>[0]) =>
  MachineEgress.layer.pipe(
    Layer.provideMerge(CredentialCallers.layer),
    Layer.provideMerge(Layer.mergeAll(Signer.layerLocal, Envelope.layerLocal, EgressControl.layerHttp)),
    Layer.provideMerge(Testing.layer),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(config(options)),
  )

const it = testEffect(layer({ envelope: true }))

const withEntry = testEffect(layer({ envelope: true, forward: true }))

describe("MachineEgress", () => {
  withEntry.live("a refused login of the same generation is replaced, and the egress forgets it", () =>
    Effect.gen(function* () {
      const service = yield* MachineEgress.Service
      const owner = yield* Seed.owner()
      const brainId = Brain.ID.create()
      yield* Seed.session({ ...owner, brainId })
      const loginOf = (refused: Option.Option<string>) =>
        service
          .entryFor(
            { workload: { kind: "brain", id: brainId, generation: 1 }, organizationId: owner.organizationId },
            refused,
          )
          .pipe(Effect.map(Option.getOrThrow))
      const first = yield* loginOf(Option.none())
      invalidations.length = 0
      const second = yield* loginOf(Option.some(first.username))
      expect(second.username).not.toBe(first.username)
      expect(invalidations).toEqual([{ login: first.username }])
      expect((yield* loginOf(Option.some(first.username))).username).toBe(second.username)
    }),
  )

  it.live("late retirement invalidates the previous login and leaves the new generation alone", () =>
    Effect.gen(function* () {
      const service = yield* MachineEgress.Service
      const callers = yield* CredentialCallers.Service
      const owner = yield* Seed.owner()
      const brainId = Brain.ID.create()
      yield* Seed.session({ ...owner, brainId })
      const first = { kind: "brain", id: brainId, generation: 1 } as const
      const next = { ...first, generation: 2 }
      const old = yield* callers.issue(
        { workload: first, organizationId: owner.organizationId },
        { egressMode: "proxy" },
      )
      yield* Seed.updateMachine(brainId, { generation: 2 })
      const current = yield* callers.issue(
        { workload: next, organizationId: owner.organizationId },
        { egressMode: "proxy" },
      )
      invalidations.length = 0
      yield* service.retire(first)
      expect(invalidations).toEqual([{ login: old.username }])
      expect(
        (yield* callers
          .issue({ workload: first, organizationId: owner.organizationId }, { egressMode: "proxy" })
          .pipe(Effect.flip))._tag,
      ).toBe("CredentialCallers.Retired")
      expect(yield* callers.placement({ workload: first, organizationId: owner.organizationId })).toEqual(Option.none())
      expect((yield* callers.verify({ kind: "Login", username: current.username })).ok).toBe(true)
    }),
  )

  it.live(
    "a new generation of a brain is refused by the hand it uses, the one it leaves and the one a chat moves to, all or nothing",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const owner = yield* Seed.owner()
        const brainId = Brain.ID.create()
        const id = Machine.ofBrain(brainId)
        const chat = yield* Seed.session({ ...owner, brainId })
        const template = yield* Seed.machineTemplate(owner.organizationId)
        const current = yield* Seed.hand(owner.spaceId, template)
        const leaving = yield* Seed.hand(owner.spaceId, template)
        yield* sql`insert into session_hand(id, session_id, machine_id, template_id, state) values
        ('shd_current', ${chat}, ${current}, ${template}, 'current'), ('shd_prior', ${chat}, ${leaving}, ${template}, 'leaving')`
        const arriving = yield* Seed.hand(owner.spaceId, template)
        yield* sql`insert into session_move(id, session_id, from_hand_id, to_hand, to_machine_id, files, asker) values
        ('mov_a', ${chat}, 'shd_current', '{"placement":"none"}', ${arriving}, 'move', '{"type":"ren","reason":"brainChange"}')`
        const change = sql`update machine set generation = generation + 1 where id = ${id}`
        const waiting = sql`select count(*)::int as waiting from machine h, machine b where b.id = ${id} and h.kind = 'hand'
        and h.refusals = jsonb_build_array(jsonb_build_object('brain', ${brainId}::text, 'before', ceil(extract(epoch from b.retired_at)), 'confirmedAt', null))`
        yield* sql.withTransaction(change.pipe(Effect.andThen(Effect.fail("rollback")))).pipe(Effect.flip)
        expect(yield* waiting).toEqual([{ waiting: 0 }])
        yield* change
        yield* change
        expect(yield* waiting).toEqual([{ waiting: 3 }])
        yield* sql`update machine set generation = generation + 1 where id = ${current}`
        expect(yield* sql`select refusals from machine where id = ${current}`).toEqual([{ refusals: [] }])
      }),
  )

  // oxlint-disable-next-line ren/no-comments -- The statements of a server from before the generation of a login was checked. It runs beside this one during a deploy, and after a revert.
  it.live("an older server still finds the login it must revoke, and cannot bring a retired one back", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const callers = yield* CredentialCallers.Service
      const owner = yield* Seed.owner()
      const id = yield* Seed.hand(owner.spaceId, yield* Seed.machineTemplate(owner.organizationId))
      const issued = yield* callers.issue(
        { workload: { kind: "hand", id, generation: 1 }, organizationId: owner.organizationId },
        { egressMode: "proxy" },
      )
      const verified = callers.verify({ kind: "Login", username: issued.username })
      const refused = { ok: false, reason: "generation_retired" } as const
      const cleanUp = sql`update credential_caller set revoked_at = now(), address = null
        where workload_kind = 'hand' and workload_id = ${id} and revoked_at is null returning username`
      const upsert = sql`insert into credential_caller (workload_kind, workload_id, generation, organization_id, proof_kind, username)
        values ('hand', ${id}, 1, ${owner.organizationId}, 'ProxyLogin', ${issued.username})
        on conflict (workload_kind, workload_id, generation) do update set revoked_at = null`
      expect((yield* verified).ok).toBe(true)
      yield* sql`update machine set generation = 2 where id = ${id}`
      expect(yield* verified).toEqual(refused)
      expect(yield* cleanUp).toEqual([{ username: issued.username }])
      yield* upsert
      expect(yield* verified).toEqual(refused)
      yield* sql`delete from machine where id = ${id}`
      expect(yield* verified).toEqual(refused)
    }),
  )

  it.live("the login of a new generation tells the egress of an older one that nobody retired", () =>
    Effect.gen(function* () {
      const service = yield* MachineEgress.Service
      const callers = yield* CredentialCallers.Service
      const owner = yield* Seed.owner()
      const id = yield* Seed.hand(owner.spaceId, yield* Seed.machineTemplate(owner.organizationId))
      const caller = (generation: number) => ({
        workload: { kind: "hand" as const, id, generation },
        organizationId: owner.organizationId,
      })
      const old = yield* callers.issue(caller(1), { egressMode: "proxy" })
      const sql = yield* SqlClient.SqlClient
      yield* sql`update machine set generation = 2 where id = ${id}`
      invalidations.length = 0
      yield* service.trafficFor(caller(2), { egress: true, forward: false })
      yield* service.trafficFor(caller(2), { egress: true, forward: false })
      expect(invalidations).toEqual([{ login: old.username }])
    }),
  )

  it.live("the next login of a hand tells the egress of the one that the hand had under its old id", () =>
    Effect.gen(function* () {
      const service = yield* MachineEgress.Service
      const callers = yield* CredentialCallers.Service
      const sql = yield* SqlClient.SqlClient
      const owner = yield* Seed.owner()
      const oldId = Hand.ID.create()
      const id = yield* Seed.hand(owner.spaceId, yield* Seed.machineTemplate(owner.organizationId), { old_id: oldId })
      const old = yield* callers.issue(
        { workload: { kind: "hand", id: oldId, generation: 1 }, organizationId: owner.organizationId },
        { egressMode: "proxy" },
      )
      yield* sql`update machine set generation = 2, old_id = null where id = ${id}`
      invalidations.length = 0
      yield* service.trafficFor(
        { workload: { kind: "hand", id, generation: 2 }, organizationId: owner.organizationId },
        { egress: true, forward: false },
      )
      expect(invalidations).toEqual([{ login: old.username }])
    }),
  )

  it.live("Ren does not start with an egress but no ENVELOPE_KEYS, so no brain waits forever in creating", () =>
    Effect.gen(function* () {
      const built = yield* Effect.promise(() =>
        Effect.runPromiseExit(Effect.scoped(Layer.build(layer({ envelope: false })))),
      )
      expect(Exit.isFailure(built)).toBe(true)
      expect(String(Exit.isFailure(built) ? built.cause : "")).toContain("ENVELOPE_KEYS")
    }),
  )

  it.live("retire revokes the brain's proxy login at once and tells the egress to close its connections", () =>
    Effect.gen(function* () {
      const machineEgress = yield* MachineEgress.Service
      const callers = yield* CredentialCallers.Service
      const owner = yield* Seed.owner()
      const brainId = Brain.ID.create()
      yield* Seed.session({ ...owner, brainId })
      const traffic = yield* machineEgress.trafficFor(
        { workload: { kind: "brain", id: brainId, generation: 1 }, organizationId: owner.organizationId },
        { egress: true, forward: true },
      )
      const proxy = MachineProvider.proxyOf(traffic)
      if (Option.isNone(proxy)) return yield* Effect.die(new Error("expected a proxy"))
      invalidations.length = 0
      yield* machineEgress.retire({ kind: "brain", id: brainId, generation: 1 })
      expect(
        yield* callers.verify({ kind: "ProxyLogin", username: proxy.value.username, password: proxy.value.password }),
      ).toEqual({ ok: false, reason: "generation_retired" })
      expect(invalidations).toEqual([{ login: proxy.value.username }])
    }),
  )

  it.live(
    "a generation keeps the mode it got first: EGRESS_MODE decides only for the next generation, and a split one without EGRESS_FORWARD_URL is replaced",
    () =>
      Effect.gen(function* () {
        const callers = yield* CredentialCallers.Service
        const owner = yield* Seed.owner()
        const brainId = Brain.ID.create()
        yield* Seed.session({ ...owner, brainId })
        const egressWith = (config: Readonly<Record<string, string>>) =>
          Layer.build(
            Layer.fresh(MachineEgress.layer).pipe(
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({ EGRESS_PROXY_ADDRESS: "egress.example.com:1080", ...config }),
                ),
              ),
            ),
          ).pipe(Effect.map((context) => Context.get(context, MachineEgress.Service)))
        const forwardUrl = "https://egress.ren.test"
        const split = yield* egressWith({ EGRESS_MODE: "split", EGRESS_FORWARD_URL: forwardUrl })
        const proxy = yield* egressWith({ EGRESS_MODE: "proxy", EGRESS_FORWARD_URL: forwardUrl })
        const withoutUrl = yield* egressWith({})
        const machine = (generation: number) => ({
          workload: { kind: "brain" as const, id: brainId, generation },
          organizationId: owner.organizationId,
        })
        const can = { egress: true, forward: true }
        const entryOf = (traffic: MachineProvider.EgressTraffic) => {
          if (traffic._tag !== "CredentialRequests") throw new Error(`expected the forward entry, got ${traffic._tag}`)
          return traffic.entry
        }

        const first = yield* split.trafficFor(machine(1), can)
        expect(entryOf(first).url).toBe(forwardUrl)
        const switched = yield* proxy.trafficFor(machine(1), can)
        expect(entryOf(switched).username).toBe(entryOf(first).username)
        const older = yield* split.trafficFor(machine(1), { egress: true, forward: false })
        expect(entryOf(older).username).toBe(entryOf(first).username)
        expect((yield* Effect.flip(withoutUrl.trafficFor(machine(1), can)))._tag).toBe(
          "MachineEgress.ForwardUnavailable",
        )

        yield* Seed.updateMachine(brainId, { generation: 2 })
        expect((yield* proxy.trafficFor(machine(2), can))._tag).toBe("All")
        expect((yield* split.trafficFor(machine(2), can))._tag).toBe("All")
        expect(
          yield* callers.verify({
            kind: "ProxyLogin",
            username: entryOf(first).username,
            password: entryOf(first).password,
          }),
        ).toEqual({ ok: false, reason: "generation_retired" })

        yield* Seed.updateMachine(brainId, { generation: 3 })
        expect((yield* split.trafficFor(machine(3), { egress: true, forward: false }))._tag).toBe("All")
        expect((yield* split.trafficFor(machine(4), { egress: false, forward: true }))._tag).toBe("None")
      }),
  )
})
