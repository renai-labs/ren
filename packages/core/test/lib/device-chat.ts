export * as DeviceChat from "./device-chat.js"

import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { SessionHand } from "@ren/schema/session-hand"
import { eq } from "drizzle-orm"
import { Effect, Layer } from "effect"
import { Access } from "../../src/access.js"
import { DeviceDrive } from "../../src/device/drive.js"
import { Drives } from "../../src/drives.js"
import { TestDrives } from "./drives.js"
import { testEffect } from "./effect.js"
import { Seed } from "./seed.js"
import { SyncFixture } from "./sync-fixture.js"

export const it = testEffect(
  Layer.merge(DeviceDrive.layer, Drives.layer).pipe(
    Layer.provideMerge(Access.layer),
    Layer.provideMerge(Testing.layer),
    Layer.provide(TestDrives.layer),
  ),
)

const schema = Database.Schema

// oxlint-disable-next-line ren/no-comments -- A chat whose hand is the device of its owner, and the brain that asks for it.
export const make = Effect.fnUntraced(function* (name?: string) {
  const database = yield* Database.Service
  const owner = yield* Seed.owner()
  const sessionId = yield* Seed.session(owner)
  const machineId = Machine.ID.create()
  const deviceId = Device.ID.create()
  yield* database.db
    .insert(schema.machine)
    .values({ id: machineId, kind: "hand", provider: "device", organization_id: owner.organizationId, phase: "ready" })
  yield* database.db.insert(schema.device).values({
    id: deviceId,
    organization_id: owner.organizationId,
    owner_user_id: owner.createdBy,
    machine_id: machineId,
    name: name ?? "Laptop",
    os: "macos",
    arch: "arm64",
  })
  yield* database.db.insert(schema.device_space).values({ device_id: deviceId, space_id: owner.spaceId })
  // oxlint-disable-next-line ren/no-comments -- The brain is awake: it applied the space's hand before the chat came to the device.
  yield* database.db
    .update(schema.brain)
    .set({ hand: { placement: "colocated" } })
    .where(eq(schema.brain.id, Brain.ofSession(sessionId)))
  yield* database.db.delete(schema.session_hand).where(eq(schema.session_hand.session_id, sessionId))
  yield* database.db.insert(schema.session_hand).values({
    id: SessionHand.ID.create(),
    session_id: sessionId,
    placement: "device",
    device_id: deviceId,
    machine_id: machineId,
  })
  const { organizationId, brainId, generation } = SyncFixture.caller(owner.organizationId, sessionId)
  const caller = { organizationId, brainId, generation, spaceId: owner.spaceId }
  return { owner, sessionId, deviceId, caller }
})
