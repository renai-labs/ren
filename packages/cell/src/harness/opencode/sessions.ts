export * as OpenCodeSessions from "./sessions.js"

import type { Session } from "@opencode/client/effect"
import { Clock, DateTime, Effect, Option, Ref, Stream } from "effect"
import { OpenCodeServer } from "./server.js"

export const roots = (server: OpenCodeServer.Instance) =>
  Stream.paginate(undefined, (cursor: Session.ListCursor | undefined) =>
    server.sessions.list({ parentID: null, ...(cursor && { cursor }) }).pipe(
      Effect.orDie,
      Effect.map((page) => [page.data, Option.fromNullishOr(page.cursor.next)] as const),
    ),
  ).pipe(Stream.runCollect)

export const watch = (server: OpenCodeServer.Instance) => {
  const client = server.client
  const activity = Effect.gen(function* () {
    const instances = Option.isSome(server.chats) ? yield* Ref.get(server.chats.value.instances) : undefined
    const snapshots = yield* Effect.forEach(yield* roots(server), (info) =>
      Effect.gen(function* () {
        // oxlint-disable-next-line ren/no-comments -- Shells live in memory. Listing them for an unopened location would start all its plugins.
        const background =
          instances && !instances.has(info.id)
            ? false
            : yield* server
                .shells(info.id, (shells) => shells.list())
                .pipe(
                  Effect.map((shells) => shells.some((shell) => shell.status === "running")),
                  Effect.orElseSucceed(() => false),
                )
        return { id: info.id, root: true, background, progress: String(DateTime.toEpochMillis(info.time.updated)) }
      }),
    )
    const active = yield* server.sessions.active
    const ids = new Set(snapshots.map((session) => session.id))
    return [
      ...snapshots,
      ...[...active].filter((id) => !ids.has(id)).map((id) => ({ id, root: false, background: false, progress: "" })),
    ].map((session) =>
      Object.assign(session, {
        active: active.has(session.id),
        interrupt: client.session.interrupt({ sessionID: session.id }).pipe(Effect.orDie, Effect.asVoid),
      }),
    )
  })

  let firstAskedAt = new Map<string, number>()
  const sessions = Effect.gen(function* () {
    const snapshots = yield* activity
    const forms = yield* Effect.forEach(
      snapshots.filter((session) => session.active),
      (session) => client.session.form.list({ sessionID: session.id }).pipe(Effect.orDie),
    ).pipe(Effect.map((lists) => lists.flat()))
    const now = yield* Clock.currentTimeMillis
    firstAskedAt = new Map(forms.map((form) => [form.id, firstAskedAt.get(form.id) ?? now]))
    return yield* Effect.forEach(snapshots, (session) =>
      Effect.gen(function* () {
        const sessionID = session.id
        const inbox = session.root ? yield* server.sessions.inbox(sessionID).pipe(Effect.orDie) : []
        const last = session.root
          ? yield* OpenCodeServer.recentMessages(server.sessions, sessionID, { limit: 50 }).pipe(
              Stream.filter(
                (message) => message.type === "idle" || message.type === "user" || message.type === "synthetic",
              ),
              Stream.runHead,
              Effect.orDie,
            )
          : Option.none()
        const ages = forms
          .filter((form) => form.sessionID === sessionID)
          .map((form) => now - (firstAskedAt.get(form.id) ?? now))
        return {
          ...session,
          inbox,
          unfinished: Option.isSome(last) && last.value.type !== "idle",
          questionAgeMs: ages.reduce<number | undefined>((oldest, age) => Math.max(oldest ?? age, age), undefined),
          resend: Effect.fn("OpenCodeHarness.resend")(function* (id: string) {
            const item = inbox.find((entry) => entry.id === id)
            if (item?.type !== "user") return
            yield* client.session
              .prompt({ sessionID: item.sessionID, id: item.id, delivery: item.delivery, text: item.payload.text })
              .pipe(Effect.orDie)
          }),
          wait: (ms: number) => client.experimental.session.wait({ sessionID }).pipe(Effect.timeout(ms), Effect.ignore),
        }
      }),
    )
  })
  return { activity, sessions }
}
