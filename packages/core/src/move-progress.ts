export * as MoveProgress from "./move-progress.js"

import { Database } from "@ren/db/database"
import type { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import { eq } from "drizzle-orm"
import { DateTime, Effect, Predicate, Schema } from "effect"
import { StandardHand } from "./standard-hand.js"

const moves = Database.Schema.session_move
const templates = Database.Schema.machine_template
const devices = Database.Schema.device

// oxlint-disable-next-line ren/no-comments -- The steps in which nothing changed on the new device. After them the files get their place there and the chat follows, so nobody can take the move back.
export const cancelable = [
  "check",
  "prepare",
  "stop",
  "pack",
  "unpack",
] as const satisfies ReadonlyArray<SessionHand.Step>

export const canCancel = (step: SessionHand.Step) => cancelable.some((each) => each === step)

export const decodeChoice = Schema.decodeUnknownSync(SessionHand.Choice)

export const nameOf = Effect.fnUntraced(function* (
  database: { readonly db: Pick<Database.Transaction, "select"> },
  choice: SessionHand.Choice,
) {
  if (choice.placement === "colocated") return "Space device"
  if (choice.placement === "standard") return StandardHand.name
  if (choice.placement === "none") return "No device"
  const found =
    choice.placement === "device"
      ? yield* database.db
          .select({ name: devices.name })
          .from(devices)
          .where(eq(devices.id, choice.deviceId))
          .pipe(Effect.orDie)
      : yield* database.db
          .select({ name: templates.name })
          .from(templates)
          .where(eq(templates.id, choice.machineTemplateId))
          .pipe(Effect.orDie)
  return found.at(0)?.name ?? "Removed device"
})

// oxlint-disable-next-line ren/no-comments -- Where a chat goes, or why its last move ended, from Ren's rows only.
export const find = Effect.fn("MoveProgress.find")(function* (
  database: Database.Interface,
  sessionId: Session.ID,
): Effect.fn.Return<Pick<SessionHand.Info, "move" | "failedMove">> {
  const row = (yield* database.db.select().from(moves).where(eq(moves.session_id, sessionId)).pipe(Effect.orDie)).at(0)
  if (!row) return { move: null, failedMove: null }
  const to = decodeChoice(row.to_hand)
  const common = { id: row.id, to, name: yield* nameOf(database, to), step: row.step }
  if (row.failed_at)
    return {
      move: null,
      failedMove: {
        ...common,
        reason: row.failure ?? "",
        // oxlint-disable-next-line ren/no-comments -- The end of a move takes the folder away when the files were not the reason.
        canLeaveFiles: row.files !== "leave" && Predicate.isNotNull(row.to_folder),
        at: DateTime.fromDateUnsafe(row.failed_at),
      },
    }
  return {
    move: {
      ...common,
      folder: row.to_folder,
      isWaitingForDevice: row.is_waiting_for_device,
      canCancel: canCancel(row.step),
    },
    failedMove: null,
  }
})
