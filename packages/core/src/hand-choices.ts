export * as HandChoices from "./hand-choices.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { MachineProvider } from "@ren/schema/machine-provider"
import type { MachineTemplate } from "@ren/schema/machine-template"
import { Machine } from "@ren/schema/machine"
import { SessionHand } from "@ren/schema/session-hand"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm"
import { Effect, Option } from "effect"
import { Machines } from "./machines.js"
import { Primitive } from "./primitive.js"
import { SpaceQueries } from "./space/queries.js"

// oxlint-disable-next-line ren/no-comments -- Whether the chat's template must stay. A chat without a machine of it has no files there: after an archive it gets the default of its space.
export const needsTemplate = isNotNull(Database.Schema.session_hand.machine_id)

const spaces = Database.Schema.space
const templates = Database.Schema.machine_template
const devices = Database.Schema.device
const machines = Database.Schema.machine
const hands = Database.Schema.session_hand

// oxlint-disable-next-line ren/no-comments -- A Ren with its brains on Cloudflare registers no provider: those brains run no program.
export const kindOf = (
  registry: Machines.Registry["Service"],
  provider: MachineProvider.ID | null,
): MachineProvider.BrainKind =>
  Option.exists(
    provider ? Machines.brain(registry, provider) : registry.defaultBrain,
    (found) => found.brain._tag === "HasOwnHand",
  )
    ? "HasOwnHand"
    : "NeedsHand"

export const spaceOf = Effect.fnUntraced(function* (transaction: Database.Transaction, spaceId: Space.ID) {
  const space = (yield* transaction
    .select({
      provider: spaces.brain_provider,
      hand_placement: spaces.hand_placement,
      hand_template_id: spaces.hand_template_id,
      hand_device_id: spaces.hand_device_id,
      isDefaultDeviceGone: SpaceQueries.isDefaultDeviceGone,
    })
    .from(spaces)
    .where(eq(spaces.id, spaceId))
    .for("share")).at(0)
  if (!space) return yield* Effect.die(new Error(`Space ${spaceId} does not exist`))
  return space
})

export const versionOf = Effect.fnUntraced(function* (transaction: Database.Transaction, id: MachineTemplate.ID) {
  const template = (yield* transaction
    .select({
      config: templates.config,
      image: templates.image,
      imageConfig: templates.image_config,
      system: templates.image_system,
    })
    .from(templates)
    .where(eq(templates.id, id))
    .for("share")).at(0)
  if (!template) return yield* Effect.die(new Error(`Machine template ${id} does not exist`))
  return {
    machineTemplateId: id,
    image: template.image,
    config: template.imageConfig ?? template.config,
    system: template.system,
  } satisfies Machine.Version
})

// oxlint-disable-next-line ren/no-comments -- A template that can run: of the organization, live and built. The read waits for an archive of it.
export const checkTemplate = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  organizationId: Auth.OrganizationID,
  id: MachineTemplate.ID,
  field: "brain" | "hand",
) {
  const template = (yield* transaction
    .select({ provider: templates.provider, image: templates.image, buildStatus: templates.build_status })
    .from(templates)
    .where(and(eq(templates.id, id), eq(templates.organization_id, organizationId), isNull(templates.archived_at)))
    .for("share")).at(0)
  if (!template)
    return yield* new Primitive.Invalid({ message: `This organization has no machine template ${id}`, field })
  // oxlint-disable-next-line ren/no-comments -- A provider that builds no image is ready at once.
  if (!template.image && template.buildStatus !== "ready")
    return yield* new Primitive.Invalid({
      message:
        template.buildStatus === "failed"
          ? `The machine template ${id} has no image: its build failed. Fix the template and save it again.`
          : `The machine template ${id} has no image yet; wait until its build is ready`,
      field,
    })
  return template.provider
})

// oxlint-disable-next-line ren/no-comments -- The device, while its owner lets the space use it. The read waits for a change of that.
export const deviceIn = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  spaceId: Space.ID,
  id: Extract<SessionHand.Choice, { readonly placement: "device" }>["deviceId"],
) {
  const allowed = Database.Schema.device_space
  return Option.fromNullishOr(
    (yield* transaction
      .select({ name: devices.name, machineId: devices.machine_id, phase: machines.phase })
      .from(devices)
      .innerJoin(allowed, and(eq(allowed.device_id, devices.id), eq(allowed.space_id, spaceId)))
      .innerJoin(machines, eq(machines.id, devices.machine_id))
      .where(and(eq(devices.id, id), isNull(devices.removed_at), SpaceQueries.isOwnerMember))
      .for("share", { of: [devices, allowed] })).at(0),
  )
})

const placements: Readonly<Record<MachineProvider.Placement, string>> = {
  colocated: "the brain’s machine",
  remote: "a machine of a template",
  standard: "Ren’s standard machine",
  device: "a device",
  none: "no device",
}

export const checkPlacement = (kind: MachineProvider.BrainKind, placement: MachineProvider.Placement) =>
  placement !== "standard" && MachineProvider.handChoices(kind).includes(placement)
    ? Effect.void
    : Effect.fail(
        new Primitive.Invalid({
          message: `The brain of this space cannot use ${placements[placement]}.`,
          field: "hand",
        }),
      )

export const defaultOf = Effect.fnUntraced(function* (
  registry: Machines.Registry["Service"],
  transaction: Database.Transaction,
  spaceId: Space.ID,
) {
  const space = yield* spaceOf(transaction, spaceId)
  return SpaceQueries.defaultHand(space, kindOf(registry, space.provider))
})

// oxlint-disable-next-line ren/no-comments -- Gives each chat the hand, unless it has one.
export const give = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  sessionIds: ReadonlyArray<Session.ID>,
  hand: SessionHand.Choice,
  options: { readonly version?: Machine.Version; readonly replacedName?: string } = {},
) {
  const device =
    hand.placement === "device"
      ? (yield* transaction
          .select({ machineId: devices.machine_id })
          .from(devices)
          .where(eq(devices.id, hand.deviceId))).at(0)
      : undefined
  // oxlint-disable-next-line ren/no-comments -- Also with a known version: the read of the newest one waits for an archive of the template.
  const newest = hand.placement === "remote" ? yield* versionOf(transaction, hand.machineTemplateId) : null
  yield* transaction
    .insert(hands)
    .values(
      sessionIds.map((sessionId) => ({
        id: SessionHand.ID.create(),
        session_id: sessionId,
        placement: hand.placement,
        template_id: hand.placement === "remote" ? hand.machineTemplateId : null,
        device_id: hand.placement === "device" ? hand.deviceId : null,
        machine_id: device?.machineId ?? null,
        target: newest && (options.version ?? newest),
        replaced_name: options.replacedName ?? null,
      })),
    )
    .onConflictDoNothing({ target: hands.session_id, where: sql`${hands.state} = 'current'` })
})
