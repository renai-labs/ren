import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { OpenCodeHost } from "@ren/cell/testing"
import { AppIdentity } from "@ren/schema/app/identity"
import { AppProfile } from "@ren/schema/app-profile"
import { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { DateTime, Effect, Queue, type Scope, Stream } from "effect"
import { Binding } from "../src/binding.js"
import { RenRpc } from "../src/rpc.js"
import { RenServer } from "./lib/ren.js"

const plugin = fileURLToPath(new URL("..", import.meta.url))

process.env["REN_TOKEN"] = "user-token"

const run = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) => body.pipe(Effect.scoped, Effect.runPromise)

const open = Effect.fnUntraced(function* (
  ren: Effect.Success<ReturnType<typeof RenServer.make>>,
  options: { readonly space?: string; readonly database?: string } = {},
) {
  const host = yield* OpenCodeHost.make(
    { plugins: [{ package: plugin, options: { url: ren.url, ...(options.space && { space: options.space }) } }] },
    { ...(options.database && { database: options.database }) },
  )
  return { host, rpc: host.client.rpc(RenRpc.Definition), at: { location: host.location } }
})

const info = (space: { readonly id: Space.ID; readonly slug: string; readonly name: string }): RenRpc.SpaceInfo => ({
  id: space.id,
  slug: space.slug,
  name: space.name,
  kind: "shared",
  description: null,
})

test("the plugin lists the joined spaces with the selected one, which is the first joined space until the user selects one", () =>
  run(
    Effect.gen(function* () {
      const ren = yield* RenServer.make()
      const opened = yield* open(ren)
      const listed = yield* opened.rpc.listSpaces({}, opened.at)
      expect(listed).toEqual({ spaces: ren.state.spaces.map(info), selected: ren.state.spaceId })
      expect(yield* opened.rpc.getSpace({}, opened.at)).toEqual(info(ren.state.alpha))
    }),
  ))

test("selecting a space stores it beyond the OpenCode process, wakes its brain, lists its models and tells subscribers", () =>
  run(
    Effect.gen(function* () {
      const ren = yield* RenServer.make()
      const beta = ren.state.beta
      ren.state.models.set(beta.id, RenServer.otherChoices)
      const database = join(mkdtempSync(join(tmpdir(), "ren-storage-")), "opencode.db")
      yield* Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* open(ren, { space: "alpha", database })
          const events = yield* Queue.unbounded<{ readonly type: string; readonly data: unknown }>()
          yield* opened.host.client.event.subscribe({ types: ["rpc.ren.spaceSelected"] }).pipe(
            Stream.runForEach((event) => Queue.offer(events, event)),
            Effect.forkScoped,
          )
          expect((yield* Queue.take(events)).type).toBe("server.connected")
          const selected = yield* opened.rpc.selectSpace({ spaceId: beta.id }, opened.at)
          expect(selected).toEqual(info(beta))
          expect(yield* Queue.take(ren.prepared)).toBe(beta.id)
          expect(yield* Queue.take(events)).toMatchObject({ type: "rpc.ren.spaceSelected", data: info(beta) })
          const models = yield* opened.host.client.model.list({ location: opened.host.location }).pipe(Effect.orDie)
          expect(models.data.filter((each) => each.providerID === "ren").map((each) => String(each.id))).toEqual([
            "stub/first-model",
            "stub/other-model",
          ])
        }),
      )
      const reopened = yield* open(ren, { space: "alpha", database })
      expect(yield* reopened.rpc.getSpace({}, reopened.at)).toEqual(info(beta))
    }),
  ))

test("a new session is a local session bound to the selected space with a Ren model, and its first prompt creates the Ren session there", () =>
  run(
    Effect.gen(function* () {
      const ren = yield* RenServer.make()
      const beta = ren.state.beta
      ren.state.models.set(beta.id, RenServer.otherChoices)
      ren.state.answer = (prompt) => {
        ren.state.delivered.add(prompt.id)
        ren.send(RenServer.frame("session.inbox.delivered", { sessionID: prompt.sessionID, inboxID: prompt.id }))
        ren.send(RenServer.frame("session.execution.succeeded", { sessionID: prompt.sessionID }))
      }
      const opened = yield* open(ren)
      yield* opened.rpc.selectSpace({ spaceId: beta.id }, opened.at)
      const chosen = yield* opened.rpc.createSession({ model: { id: "stub/first-model" } }, opened.at)
      const fallback = yield* opened.rpc.createSession({ model: { id: "stub/stub-model" } }, opened.at)
      const local = (sessionID: string) =>
        opened.host.client.session.get({ sessionID: Binding.LocalID.make(sessionID) }).pipe(Effect.orDie)
      expect(chosen.spaceId).toBe(beta.id)
      expect(yield* local(chosen.sessionID)).toMatchObject({
        metadata: { ren: { spaceId: beta.id } },
        model: { providerID: "ren", id: "stub/first-model" },
      })
      expect(yield* local(fallback.sessionID)).toMatchObject({ model: { providerID: "ren", id: "stub/other-model" } })
      expect(ren.state.created).toEqual([])

      const sessionID = Binding.LocalID.make(chosen.sessionID)
      yield* opened.host.client.session.prompt({ sessionID, text: "hello" }).pipe(Effect.orDie)
      yield* opened.host.client.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
      expect(ren.state.created).toEqual([
        { id: Session.ID.make(chosen.sessionID), spaceId: beta.id, model: { providerID: "stub", id: "first-model" } },
      ])
      expect((yield* local(chosen.sessionID)).metadata).toEqual({
        ren: { spaceId: beta.id, sessionId: chosen.sessionID },
      })
    }),
  ))

test("the plugin lists the selected space's repositories and the GitHub ones to add, and adds one to the space", () =>
  run(
    Effect.gen(function* () {
      const ren = yield* RenServer.make()
      ren.state.github = [
        { kind: "github", url: "https://github.com/acme/web", name: "acme/web", description: "The website" },
        { kind: "github", url: "https://github.com/acme/api", name: "acme/api" },
      ]
      const opened = yield* open(ren)
      const empty = yield* opened.rpc.repositories({}, opened.at)
      expect(empty).toEqual({
        references: [],
        canUpdate: true,
        githubConnected: true,
        candidates: [
          { name: "acme/web", url: "https://github.com/acme/web", description: "The website" },
          { name: "acme/api", url: "https://github.com/acme/api", description: "acme/api" },
        ],
      })
      expect(yield* opened.rpc.addRepository({ url: "https://github.com/acme/web" }, opened.at)).toEqual({
        alias: "web",
      })
      const after = yield* opened.rpc.repositories({}, opened.at)
      expect(after.references.map((reference) => reference.repository)).toEqual(["https://github.com/acme/web"])
      expect(after.candidates.map((candidate) => candidate.name)).toEqual(["acme/api"])
      const again = yield* Effect.flip(opened.rpc.addRepository({ url: "https://github.com/acme/web" }, opened.at))
      expect(again.message).toContain("already in this space")
    }),
  ))

const profile = (
  name: string,
  items: ReadonlyArray<{
    readonly mcp: string
    readonly kind: "oauth" | "fields"
    readonly status: AppProfile.ItemStatus
    readonly optional?: boolean
  }>,
): AppProfile.Info => ({
  id: AppProfile.ID.make(`apf_${name.toLowerCase()}`),
  appId: AppIdentity.ID.make(`app_${name.toLowerCase()}`),
  appSlug: name.toLowerCase(),
  slug: name.toLowerCase(),
  name,
  kind: "shared",
  userId: null,
  allSpaces: true,
  spaces: [],
  hiddenSpaces: 0,
  canAccess: true,
  canShareEverySpace: true,
  canAdd: [],
  canRemove: [],
  links: [],
  items: items.map((item) => ({
    item: { mcp: item.mcp },
    kind: item.kind,
    label: item.mcp.toUpperCase(),
    name: item.mcp,
    status: item.status,
    optional: item.optional ?? false,
    credentialId: null,
    holder: null,
  })),
  unused: [],
  oauthApps: [],
  skipped: [],
  createdBy: null,
  createdAt: DateTime.nowUnsafe(),
  updatedAt: DateTime.nowUnsafe(),
})

test("the plugin lists the space's apps by their worst required item, and starts a sign-in for one that needs it", () =>
  run(
    Effect.gen(function* () {
      const ren = yield* RenServer.make()
      ren.state.profiles = [
        profile("Linear", [
          { mcp: "linear", kind: "oauth", status: "missing" },
          { mcp: "extra", kind: "oauth", status: "reconnect", optional: true },
        ]),
        profile("Stripe", [{ mcp: "stripe", kind: "fields", status: "missing" }]),
        profile("Notion", [{ mcp: "notion", kind: "oauth", status: "ok" }]),
      ]
      const opened = yield* open(ren)
      const listed = yield* opened.rpc.apps({}, opened.at)
      expect(listed.apps.map((each) => [each.name, each.status, each.nextSignIn])).toEqual([
        ["Linear", "missing", "linear"],
        ["Stripe", "missing", undefined],
        ["Notion", "ok", undefined],
      ])
      expect(listed.web).toBe(`${new URL(ren.url).origin}/spaces/${ren.state.spaceId}/apps`)
      expect(yield* opened.rpc.connectApp({ profileId: "apf_linear", mcp: "linear" }, opened.at)).toEqual({
        url: "https://sign-in.test/linear",
      })
      expect(ren.state.signIns).toEqual([{ profileId: "apf_linear", mcp: "linear" }])
    }),
  ))
