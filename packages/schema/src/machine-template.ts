export * as MachineTemplate from "./machine-template.js"

import { Effect, Option, Schema } from "effect"
import { Auth } from "./auth.js"
import { MachineProvider } from "./machine-provider.js"
import { HostName } from "./host-name.js"
import { Identifier } from "./identifier.js"
import { Pagination } from "./pagination.js"
import { PreviewPlatform } from "./preview-platform.js"
import { Primitive } from "./primitive.js"

export const ID = Identifier.make("tpl", "MachineTemplate.ID")
export type ID = typeof ID.Type

export const maximumSessionsPerMachine = 100

export const defaultSessionsPerMachine = 8

const SessionsPerMachine = Schema.Int.check(
  Schema.isBetween(
    { minimum: 1, maximum: maximumSessionsPerMachine },
    { message: `Use 1 to ${maximumSessionsPerMachine} sessions per machine.` },
  ),
)

const SessionsPerMachineInput = {
  sessionsPerMachine: Schema.optional(SessionsPerMachine),
  sessionsPerEnvironment: Schema.optional(SessionsPerMachine).annotate({
    description: "The old name of `sessionsPerMachine`, which wins.",
  }),
}

export const maximumAllowedHosts = 100

export const Networking = Schema.Union([
  Schema.Struct({ type: Schema.Literal("unrestricted") }),
  Schema.Struct({
    type: Schema.Literal("limited"),
    allowPackageManagers: Schema.Boolean.annotate({
      description: "Allow the hosts of npm, PyPI, the Debian and Ubuntu mirrors and the Go module proxy.",
    }),
    allowMcpServers: Schema.Boolean.annotate({ description: "Allow the hosts of the MCP servers of the space." }),
    allowedHosts: Schema.Array(HostName.Pattern).check(Schema.isMaxLength(maximumAllowedHosts)),
  }),
]).annotate({
  identifier: "MachineTemplate.Networking",
  description:
    "Where a machine of the template can connect. A limited machine always reaches the hosts of the credentials of its space.",
})
export type Networking = typeof Networking.Type

const unrestricted = { type: "unrestricted" } as const satisfies Networking

// oxlint-disable-next-line ren/no-comments -- A setting of each provider's config, so a machine keeps what the config of its image promised.
export const PlatformsConfig = Schema.Struct({
  platforms: Schema.optionalKey(
    Schema.Array(PreviewPlatform.Name).annotate({
      title: "Preview platforms",
      description:
        "The platforms that this machine can show running apps on: web, ios or android. One per line. Ren reports a problem of this machine when a tool for one of them is missing.",
      examples: [["web"]],
    }),
  ),
})

const decodePlatforms = Schema.decodeUnknownOption(PlatformsConfig)

export const platformsOf = (config: Schema.Json) =>
  Option.getOrElse(decodePlatforms(config), (): typeof PlatformsConfig.Type => ({}))

export const BuildStatus = Schema.Literals(["queued", "building", "ready", "failed"]).annotate({
  identifier: "MachineTemplate.BuildStatus",
  description: "The state of the latest build of the image. A provider that builds no image is ready at once.",
})
export type BuildStatus = typeof BuildStatus.Type

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  organizationId: Auth.OrganizationID,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  provider: MachineProvider.ID,
  config: Schema.Json,
  sessionsPerMachine: Schema.Int,
  sessionsPerEnvironment: Schema.Int.annotate({ description: "The old name of `sessionsPerMachine`." }),
  networking: Networking,
  platforms: Schema.optionalKey(Schema.Array(PreviewPlatform.Name)).annotate({
    description:
      "The platforms that the config says a machine of the template can show running apps on. Left out: nobody declared them.",
  }),
  buildStatus: BuildStatus,
  image: Schema.NullOr(Schema.String).annotate({
    description: "The last image that built. Machines use it while a later build runs or after it fails.",
  }),
  buildError: Schema.NullOr(Schema.String).annotate({ description: "Why the latest build failed." }),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  archivedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "MachineTemplate.Info" })

export interface ListInput extends Schema.Schema.Type<typeof ListInput> {}
export const ListInput = Schema.Struct({
  ...Pagination.fields(50),
}).annotate({ identifier: "MachineTemplate.ListInput" })

const Page = Pagination.Page(Info).annotate({ identifier: "MachineTemplate.Page" })

export interface CreateInput extends Schema.Schema.Type<typeof CreateInput> {}
export const CreateInput = Schema.Struct({
  name: Primitive.Name,
  description: Schema.optional(Schema.String),
  provider: MachineProvider.ID,
  config: Schema.Json.annotate({ description: "The settings of the provider. Its schema is in the provider list." }),
  ...SessionsPerMachineInput,
  networking: Networking.pipe(Schema.withDecodingDefaultKey(Effect.succeed(unrestricted))),
}).annotate({ identifier: "MachineTemplate.CreateInput" })

export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
export const UpdateInput = Schema.Struct({
  name: Schema.optional(Primitive.Name),
  description: Schema.optional(Schema.NullOr(Schema.String)),
  config: Schema.optional(
    Schema.Json.annotate({
      description: "A changed config queues a build. A machine gets the new image when it wakes.",
    }),
  ),
  ...SessionsPerMachineInput,
  networking: Schema.optional(Networking),
}).annotate({ identifier: "MachineTemplate.UpdateInput" })

export interface UpdatePreview extends Schema.Schema.Type<typeof UpdatePreview> {}
export const UpdatePreview = Schema.Struct({
  updated: Schema.Int.annotate({
    description: "Machines that run the added steps at their next wake and keep their files.",
  }),
  replaced: Schema.Int.annotate({ description: "Machines that a new one replaces at their next wake." }),
  files: Schema.Literals(["deleted", "moved"]),
}).annotate({ identifier: "MachineTemplate.UpdatePreview" })

export interface RetryBuildInput extends Schema.Schema.Type<typeof RetryBuildInput> {}
export const RetryBuildInput = Schema.Struct({}).annotate({ identifier: "MachineTemplate.RetryBuildInput" })

export interface AffectedSpacesInput extends Schema.Schema.Type<typeof AffectedSpacesInput> {}
export const AffectedSpacesInput = Schema.Struct({}).annotate({ identifier: "MachineTemplate.AffectedSpacesInput" })

export interface AffectedSpaces extends Schema.Schema.Type<typeof AffectedSpaces> {}
export const AffectedSpaces = Schema.Struct({
  spaces: Schema.Array(
    Schema.Struct({ id: Schema.String.annotate({ description: "The space’s id." }), name: Schema.String }),
  ),
}).annotate({
  identifier: "MachineTemplate.AffectedSpaces",
  description:
    "The live spaces whose settings name the machine, or whose brains or chats still run on it. A shutdown of each applies a change of the machine now.",
})

export const definition = Primitive.define({
  name: "machine-template",
  plural: "machine-templates",
  id: ID,
  info: Info,
  list: { input: ListInput, page: Page },
  get: "id",
  create: { input: CreateInput, result: Info },
  update: { input: UpdateInput, result: Info },
  archive: true,
  actions: {
    retryBuild: { input: RetryBuildInput, result: Info },
    affectedSpaces: { input: AffectedSpacesInput, result: AffectedSpaces },
  },
})
