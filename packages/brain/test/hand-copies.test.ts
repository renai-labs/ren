import { expect } from "bun:test"
import { Executor } from "@ren/executor/executor"
import { TestHand, testEffect } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Context, Effect, Layer, Struct } from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { GitHosts } from "../src/git/hosts.js"
import { HandConnections } from "../src/hand/connections.js"
import { HandCopies } from "../src/hand/copies.js"
import { SkillSource } from "../src/skill/source.js"
import { TestAccess } from "./lib/access.js"
import { TestGitHub } from "./lib/github.js"

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-hand-")))
const it = testEffect(TestHand.layer({ machineId, workspace }))

const encoder = new TextEncoder()

const noHosts = GitHosts.make([])

const copiesOf = Effect.fnUntraced(function* (
  options: { readonly hosts?: GitHosts.Interface; readonly access?: Partial<Hand.Access> } = {},
) {
  const sessionId = Session.ID.create()
  const directory = join(workspace, sessionId)
  const accessOf = (generation: number) =>
    Effect.flatMap(TestHand.url, (url) =>
      TestHand.access({ url, machineId, brain: Brain.ofSession(sessionId), directory, generation }),
    ).pipe(Effect.map((access): Hand.Access => ({ ...access, egress: true, ...options.access })))
  const context = yield* Layer.build(TestAccess.memory(new Map([[sessionId, yield* accessOf(1)]])))
  const connections = Context.get(
    yield* Layer.build(
      HandConnections.layer.pipe(Layer.provide(Layer.succeedContext(context)), Layer.provide(FetchHttpClient.layer)),
    ),
    HandConnections.Service,
  )
  return {
    directory,
    copies: HandCopies.make(connections, sessionId, options.hosts ?? noHosts),
    replace: (generation: number) =>
      Effect.flatMap(accessOf(generation), (access) =>
        Context.get(context, TestAccess.Memory).set(sessionId, access),
      ).pipe(Effect.andThen(connections.release(sessionId))),
    move: Effect.gen(function* () {
      const nextId = Machine.ID.create()
      const next = yield* Layer.build(Layer.fresh(TestHand.layer({ machineId: nextId, workspace })))
      const access = yield* TestHand.access({
        url: yield* TestHand.url.pipe(Effect.provide(next)),
        machineId: nextId,
        brain: Brain.ofSession(sessionId),
        directory,
        generation: 1,
      })
      yield* Context.get(context, TestAccess.Memory).set(sessionId, access)
      yield* connections.release(sessionId)
    }),
  }
})

const inline = (path: string, files: Readonly<Record<string, string>>): HandCopies.Item => ({
  path,
  copy: {
    type: "inline",
    files: Object.keys(files).map((file) => ({ path: file, bytes: encoder.encode(files[file] ?? "") })),
  },
})

const read = (path: string) => Effect.promise(() => Bun.file(path).text())

const exists = (path: string) => Effect.promise(() => Bun.file(path).exists())

it.live("puts inline files on the hand once, and a copy that fails leaves nothing behind", () =>
  Effect.gen(function* () {
    const session = yield* copiesOf()
    const target = join(session.directory, ".ren", "skills", "forms", "r1")
    const escaping = inline(target, { "SKILL.md": "body", "../escaped.txt": "x" })
    expect(yield* session.copies.ensure([escaping])).toEqual([
      { item: escaping, message: "../escaped.txt is not a path inside it" },
    ])
    expect(yield* Effect.promise(() => readdir(join(session.directory, ".ren", "skills", "forms")))).toEqual([])
    expect(yield* session.copies.ensure([inline(target, { "scripts/fill.sh": "echo 1\n", "empty.txt": "" })])).toEqual(
      [],
    )
    yield* session.copies.turnStarted
    yield* session.copies.ensure([inline(target, { "scripts/fill.sh": "echo 2\n" })])
    expect([yield* read(join(target, "scripts/fill.sh")), yield* read(join(target, "empty.txt"))]).toEqual([
      "echo 1\n",
      "",
    ])
  }),
)

it.live("the hand downloads a private GitHub skill's folder at its commit itself", () =>
  Effect.gen(function* () {
    const github = yield* TestGitHub.make({ isPrivate: true })
    const first = yield* github.commit({
      "skills/pdf/SKILL.md": "first",
      "skills/pdf/scripts/fill.py": "print('first')\n",
      "README.md": "repository",
    })
    yield* github.commit({ "skills/pdf/scripts/fill.py": "print('second')\n" })
    const source = SkillSource.make(yield* TestGitHub.hostsOf(github))
    const resolved = yield* source.resolve({ url: github.url, path: "skills/pdf", ref: first })
    const session = yield* copiesOf()
    const target = join(session.directory, ".ren", "skills", "pdf", first.slice(0, 12))
    yield* session.copies.ensure([
      { path: target, copy: { type: "archive", lookup: resolved.lookup, unpack: { folder: "skills/pdf" } } },
    ])
    expect(yield* read(join(target, "scripts/fill.py"))).toBe("print('first')\n")
    expect(yield* Effect.promise(() => readdir(target))).toEqual(expect.arrayContaining(["SKILL.md", "scripts"]))
    expect(yield* exists(join(target, "README.md"))).toBe(false)
  }),
)

it.live(
  "one copy that fails among several returns its failure, the others copy, and the next call tries it again",
  () =>
    Effect.gen(function* () {
      const github = yield* TestGitHub.make()
      const main = yield* github.commit({ "guide.md": "main" })
      const release = yield* github.commit({ "guide.md": "release" }, "release")
      const hosts = yield* TestGitHub.hostsOf(github)
      const session = yield* copiesOf()
      const itemOf = Effect.fnUntraced(function* (ref: string) {
        const lookup = yield* hosts.lookup(github.url, ref)
        return {
          path: join(session.directory, "..", ".ren", "references", ref),
          copy: { type: "archive" as const, lookup, unpack: { folder: "." } },
        }
      })
      const first = yield* itemOf(main)
      const second = yield* itemOf(release)
      const items = [first, second]
      yield* github.breakArchive(release)
      const failures = yield* session.copies.ensure(items)
      expect(failures.map((failure) => [failure.item.path, failure.message])).toEqual([
        [second.path, "The archive answered 503"],
      ])
      expect(yield* read(join(first.path, "guide.md"))).toBe("main")
      yield* github.breakArchive(undefined)
      const before = (yield* github.requests).length
      expect(yield* session.copies.ensure(items)).toEqual([])
      expect((yield* github.requests).slice(before).filter((request) => request.includes("/tarball/"))).toHaveLength(1)
      expect(yield* read(join(second.path, "guide.md"))).toBe("release")
    }),
)

it.live(
  "a hand without an egress gets a private archive by a temporary link, one new link when it expired, and no link for a folder it has",
  () =>
    Effect.gen(function* () {
      const github = yield* TestGitHub.make({ isPrivate: true })
      const commit = yield* github.commit({ "guide.md": "private" })
      const hosts = yield* TestGitHub.hostsOf(github)
      const lookup = yield* hosts.lookup(github.url)
      const session = yield* copiesOf({ hosts, access: { egress: false } })
      const itemOf = (name: string): HandCopies.Item => ({
        path: join(session.directory, name),
        copy: { type: "archive", lookup, unpack: { folder: "." } },
      })
      const links = Effect.map(
        github.requests,
        (all) => all.filter((path) => path.includes(`/tarball/${commit}`)).length,
      )
      yield* github.expire(1)
      expect(yield* session.copies.ensure([itemOf("first")])).toEqual([])
      expect([yield* read(join(session.directory, "first", "guide.md")), yield* links]).toEqual(["private", 2])
      yield* session.copies.turnStarted
      yield* session.copies.ensure([itemOf("first")])
      expect(yield* links).toBe(2)
      yield* github.expire(2)
      expect((yield* session.copies.ensure([itemOf("second")])).map((failure) => failure.message)).toEqual([
        "The archive answered 404",
      ])
      expect(yield* links).toBe(4)
      const downloads = (yield* github.authorizations).filter((request) => request[0].startsWith("/codeload/"))
      expect(downloads.map((request) => request[1])).toEqual([null, null, null, null])
    }),
)

it.live("a person's own device gets no app setup, and no drive mount although it could mount one", () =>
  Effect.gen(function* () {
    const mounted: Array<string> = []
    const able = Layer.effect(
      Executor.Service,
      Effect.map(Executor.Service, (executor) =>
        Executor.Service.of({
          ...executor,
          hello: Struct.assign(executor.hello, { mount: true }),
          mount: (input) => Effect.sync(() => void mounted.push(input.path)),
        }),
      ),
    ).pipe(Layer.provide(Layer.fresh(Executor.layer)))
    const computer = yield* Layer.build(Layer.fresh(TestHand.layer({ machineId, workspace, executor: able })))
    const url = new URL(yield* TestHand.url.pipe(Effect.provide(computer)))
    const drive: HandCopies.Item = {
      path: join(workspace, crypto.randomUUID()),
      copy: {
        type: "mount",
        remote: {
          type: "s3",
          bucket: "drives",
          prefix: "org_1/drives/org/",
          region: "us-east-1",
          placeholder: "ren:DRIVE",
        },
        access: "read",
      },
    }
    const cloud = yield* copiesOf({ access: { url } })
    expect(yield* cloud.copies.ensure([drive])).toEqual([])
    expect(mounted).toEqual([drive.path])
    const own = yield* copiesOf({ access: { url, egress: false, canGetKeys: false, abilities: ["shell", "files"] } })
    expect((yield* own.copies.ensure([drive])).map((failure) => failure.item)).toEqual([drive])
    expect(mounted).toEqual([drive.path])
    const session = yield* copiesOf({ access: { egress: false, canGetKeys: false, abilities: ["shell", "files"] } })
    const ran = join(workspace, crypto.randomUUID())
    const setup: HandCopies.Item = {
      path: "setup:tools",
      copy: {
        type: "setup",
        entries: [{ key: crypto.randomUUID(), name: "tools", steps: [{ command: `touch ${ran}`, user: "user" }] }],
      },
    }
    expect(yield* session.copies.ensure([setup])).toEqual([])
    expect(yield* exists(ran)).toBe(false)
  }),
)

it.live("a mount on a hand that cannot mount fails at once, and is tried again at the next turn", () =>
  Effect.gen(function* () {
    const session = yield* copiesOf()
    const item: HandCopies.Item = {
      path: join(session.directory, ".ren", "drives", "space"),
      copy: {
        type: "mount",
        remote: {
          type: "s3",
          bucket: "drives",
          prefix: "org_1/drives/org/",
          region: "us-east-1",
          endpoint: "http://127.0.0.1:1",
          placeholder: "ren:DRIVE",
        },
        access: "read",
      },
    }
    const failure = { item, message: "its environment has no rclone or no usable /dev/fuse" }
    expect(yield* session.copies.ensure([item])).toEqual([failure])
    expect(yield* session.copies.ensure([item])).toEqual([failure])
    yield* session.copies.turnStarted
    expect(yield* session.copies.ensure([item])).toEqual([failure])
  }),
)

it.live("a setup that fails keeps its failure until the next turn, then runs again", () =>
  Effect.gen(function* () {
    const session = yield* copiesOf()
    const log = join(workspace, `${crypto.randomUUID()}.log`)
    const ready = join(workspace, crypto.randomUUID())
    const command = `echo run >> ${log}; test -e ${ready} || { echo not ready >&2; exit 4; }`
    const item: HandCopies.Item = {
      path: "setup:flaky",
      copy: {
        type: "setup",
        entries: [{ key: crypto.randomUUID(), name: "flaky", steps: [{ command, user: "user" }] }],
      },
    }
    const failed = [{ item, message: `Setup of flaky failed: ${command} exited with 4: not ready` }]
    expect(yield* session.copies.ensure([item])).toEqual(failed)
    expect(yield* session.copies.ensure([item])).toEqual(failed)
    yield* Effect.promise(() => Bun.write(ready, ""))
    yield* session.copies.turnStarted
    expect(yield* session.copies.ensure([item])).toEqual([])
    expect(yield* read(log)).toBe("run\nrun\n")
  }),
)

it.live("a copy that a chat deletes comes back after turnStarted and for a new generation, not before", () =>
  Effect.gen(function* () {
    const session = yield* copiesOf()
    const target = join(session.directory, ".ren", "skills", "notes", "r1")
    const item = inline(target, { "notes.md": "notes" })
    yield* session.copies.ensure([item])
    const removed = Effect.promise(() => rm(target, { recursive: true, force: true }))
    yield* removed
    yield* session.copies.ensure([item])
    expect(yield* exists(join(target, "notes.md"))).toBe(false)
    yield* session.copies.turnStarted
    yield* session.copies.ensure([item])
    expect(yield* read(join(target, "notes.md"))).toBe("notes")
    yield* removed
    yield* session.replace(2)
    yield* session.copies.ensure([item])
    expect(yield* read(join(target, "notes.md"))).toBe("notes")
  }),
)

it.live("moving to another hand at generation 1 copies required files again", () =>
  Effect.gen(function* () {
    const session = yield* copiesOf()
    const target = join(session.directory, ".ren", "skills", "move", "r1")
    const item = inline(target, { "notes.md": "required on the destination" })
    expect(yield* session.copies.ensure([item])).toEqual([])
    yield* Effect.promise(() => rm(target, { recursive: true, force: true }))
    yield* session.move
    expect(yield* session.copies.ensure([item])).toEqual([])
    expect(yield* exists(join(target, "notes.md"))).toBe(true)
  }),
)
