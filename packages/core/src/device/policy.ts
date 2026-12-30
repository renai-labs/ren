export * as DevicePolicy from "./policy.js"

import { Device } from "@ren/schema/device"
import type { Policy } from "@ren/schema/policy"
import { Primitive } from "@ren/schema/primitive"
import type { Access } from "../access.js"
import type { Actor } from "../actor.js"
import { SpacePolicy } from "../space/policy.js"

export const facts = {
  owner: "device.owner",
  spaceMember: "device.space-member",
  agent: "device.agent",
} as const

export const actions = {
  list: Primitive.action(Device.definition, "list"),
  get: Primitive.action(Device.definition, "get"),
  update: Primitive.action(Device.definition, "update"),
  archive: Primitive.action(Device.definition, "archive"),
  connect: `${Device.definition.name}.connect`,
} as const

const every = SpacePolicy.organizationRoles

// oxlint-disable-next-line ren/no-comments -- A device is a person's own computer: only they decide who can use it. An admin can remove it and do nothing else with it, for a person who left. An agent uses a device and never manages one.
export const documents = [
  {
    resource: Device.definition.name,
    rules: [
      { actions: [actions.list, actions.get], effect: "allow", roles: every, when: [facts.owner] },
      { actions: [actions.list, actions.get], effect: "allow", roles: every, when: [facts.spaceMember] },
      { actions: [actions.update, actions.archive], effect: "allow", roles: every, when: [facts.owner] },
      { actions: [actions.archive], effect: "allow", roles: SpacePolicy.administratorRoles, when: [] },
      { actions: [actions.connect], effect: "allow", roles: every, when: [] },
      {
        actions: [actions.update, actions.archive, actions.connect],
        effect: "deny",
        roles: every,
        when: [facts.agent],
      },
    ],
  },
] satisfies ReadonlyArray<typeof Policy.Document.Encoded>

export const resource = (
  actor: Actor.Info,
  holds: { readonly isOwner: boolean; readonly isSpaceMember: boolean } = { isOwner: false, isSpaceMember: false },
): Access.Resource => ({
  organizationId: actor.organizationId,
  facts: [
    ...(holds.isOwner ? [facts.owner] : []),
    ...(holds.isSpaceMember ? [facts.spaceMember] : []),
    ...(actor.agent ? [facts.agent] : []),
  ],
})
