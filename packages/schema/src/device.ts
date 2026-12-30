export * as Device from "./device.js"

import { Auth } from "./auth.js"
import { DeviceIdentity } from "./device/identity.js"
import { Identifier } from "./identifier.js"
import { Pagination } from "./pagination.js"
import { Primitive } from "./primitive.js"
import { Space } from "./space.js"
import { Schema } from "effect"
import { Machine } from "./machine.js"

export const ID = DeviceIdentity.ID
export type ID = DeviceIdentity.ID

export const PairingID = Identifier.make("dpr", "Device.PairingID")
export type PairingID = typeof PairingID.Type

export const Os = Schema.Literals(["macos", "linux"]).annotate({ identifier: "Device.Os" })
export type Os = typeof Os.Type

export const Arch = Schema.Literals(["arm64", "x64"]).annotate({ identifier: "Device.Arch" })
export type Arch = typeof Arch.Type

export const maximumNameLength = 64

// oxlint-disable-next-line ren/no-comments -- The computer that asks picks its name, and the approval page and the terminal show it. An invisible character could change how the text around it reads.
export const Name = Primitive.Name.check(
  Schema.isMaxLength(maximumNameLength, { message: `Use ${maximumNameLength} characters or fewer.` }),
  Schema.makeFilter((name) => !/\p{C}/u.test(name) || "Remove the invisible characters."),
).annotate({ identifier: "Device.Name" })

export const Code = Schema.String.check(Schema.isPattern(/^[A-HJ-NP-Z]{4}-[2-9]{4}$/u)).annotate({
  identifier: "Device.Code",
  description: "The short code of a pairing, such as KTRW-2948. It is valid for 10 minutes.",
})

const KeepsCheckpoints = Schema.Boolean.annotate({
  description:
    "Ren keeps a copy of work that is not pushed yet, so a chat can go on while the device is offline. Ignored files and `.env` files are not in it. Keys in other files of the repository are.",
})

const LetsAgentsMove = Schema.Boolean.annotate({
  description: "An agent can move its chat to or from this device. When it is off, only a person can.",
})

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  organizationId: Auth.OrganizationID,
  ownerUserId: Auth.UserID,
  ownerName: Schema.String,
  name: Primitive.Name,
  os: Os,
  arch: Arch,
  abilities: Machine.Abilities,
  executorVersion: Schema.NullOr(Schema.String),
  browsers: Schema.Array(Schema.String).annotate({
    description: "The browsers that are connected to browse, such as Chrome.",
  }),
  isOnline: Schema.Boolean,
  offlineSince: Schema.NullOr(Schema.DateTimeUtc),
  chats: Schema.Int.annotate({ description: "How many chats use it now." }),
  spaceIds: Schema.Array(Space.ID).annotate({
    description: "For a caller who is not the owner: only the caller’s spaces.",
  }),
  keepsCheckpoints: KeepsCheckpoints,
  letsAgentsMove: LetsAgentsMove,
  isRelayBehind: Schema.Boolean.annotate({
    description:
      "Ren could not tell the relay about a removal yet, and tries again. The owner sees an error until then.",
  }),
  createdAt: Schema.DateTimeUtc,
  archivedAt: Schema.NullOr(Schema.DateTimeUtc).annotate({ description: "When the owner removed it." }),
}).annotate({ identifier: "Device.Info" })

export interface ListInput extends Schema.Schema.Type<typeof ListInput> {}
export const ListInput = Schema.Struct({
  owned: Schema.optional(Schema.Boolean).annotate({ description: "Only the caller’s own devices." }),
  ...Pagination.fields(50),
}).annotate({ identifier: "Device.ListInput" })

const Page = Schema.Struct({
  ...Pagination.Page(Info).fields,
  canConnect: Schema.Boolean.annotate({
    description: "False on a Ren that has no relay for devices, so nobody can connect one.",
  }),
}).annotate({ identifier: "Device.Page" })

export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
export const UpdateInput = Schema.Struct({
  name: Schema.optional(Name),
  spaceIds: Schema.optional(Schema.Array(Space.ID)).annotate({
    description:
      "All spaces that can use it. It replaces the list. Only a person in the browser, who sees the warning, can add a space.",
  }),
  keepsCheckpoints: Schema.optional(Schema.Boolean).annotate({
    description: "Only a person in the browser, who sees what Ren keeps, can turn it on.",
  }),
  letsAgentsMove: Schema.optional(Schema.Boolean).annotate({
    description: "Only a person in the browser can turn it on, so that no agent can.",
  }),
}).annotate({ identifier: "Device.UpdateInput" })

export const definition = Primitive.define({
  name: "device",
  plural: "devices",
  id: ID,
  info: Info,
  list: { input: ListInput, page: Page },
  get: "id",
  update: { input: UpdateInput, result: Info },
  archive: true,
})

export interface StartPairingInput extends Schema.Schema.Type<typeof StartPairingInput> {}
export const StartPairingInput = Schema.Struct({ name: Name, os: Os, arch: Arch }).annotate({
  identifier: "Device.StartPairingInput",
})

export interface Pairing extends Schema.Schema.Type<typeof Pairing> {}
export const Pairing = Schema.Struct({
  id: PairingID,
  code: Code,
  secret: Schema.String.annotate({
    description: "Only this terminal has it. It asks for the device token with it.",
  }),
  approveUrl: Schema.String,
  expiresAt: Schema.DateTimeUtc,
}).annotate({ identifier: "Device.Pairing" })

export interface FindPairingInput extends Schema.Schema.Type<typeof FindPairingInput> {}
export const FindPairingInput = Schema.Struct({ code: Code }).annotate({
  identifier: "Device.FindPairingInput",
  description: "The code is in the body, because servers and browsers keep the URLs of requests.",
})

export interface PairingRequest extends Schema.Schema.Type<typeof PairingRequest> {}
export const PairingRequest = Schema.Struct({
  id: PairingID,
  code: Code,
  name: Schema.String,
  os: Os,
  arch: Arch,
  address: Schema.NullOr(Schema.String).annotate({
    description: "The network address of the terminal that asks. Null when Ren cannot tell it.",
  }),
  expiresAt: Schema.DateTimeUtc,
}).annotate({ identifier: "Device.PairingRequest", description: "What the approval page shows." })

export interface ApproveInput extends Schema.Schema.Type<typeof ApproveInput> {}
export const ApproveInput = Schema.Struct({
  isOwnComputer: Schema.Literal(true).annotate({
    description:
      "The tick “This code is on a computer that I am setting up right now”. Ren refuses the call without it.",
  }),
  organizationId: Auth.OrganizationID.annotate({
    description: "The organization that the page showed. Ren refuses the call when another one is active now.",
  }),
  keepsCheckpoints: KeepsCheckpoints,
  letsAgentsMove: LetsAgentsMove,
}).annotate({ identifier: "Device.ApproveInput" })

export const Claimed = Schema.Union([
  Schema.Struct({ status: Schema.Literal("waiting") }),
  Schema.Struct({ status: Schema.Literals(["denied", "expired"]) }),
  Schema.Struct({
    status: Schema.Literal("approved"),
    deviceId: ID,
    deviceToken: Schema.RedactedFromValue(Schema.String),
    deviceName: Schema.String,
    organizationName: Schema.String,
    approvedBy: Schema.String,
  }),
]).annotate({ identifier: "Device.Claimed" })
export type Claimed = typeof Claimed.Type

export interface Program extends Schema.Schema.Type<typeof Program> {}
export const Program = Schema.Struct({
  version: Schema.String,
  url: Schema.String,
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
  sizeBytes: Schema.Int,
  isRequired: Schema.Boolean.annotate({ description: "An older executor cannot connect any more." }),
}).annotate({ identifier: "Device.Program", description: "The executor for one computer." })
