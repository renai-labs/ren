export * as ChannelInstall from "./channel-install.js"

import { Schema } from "effect"
import { Agent } from "./agent.js"
import { Auth } from "./auth.js"
import { Channel } from "./channel.js"
import { Identifier } from "./identifier.js"
import { Pagination } from "./pagination.js"
import { Primitive } from "./primitive.js"
import { Space } from "./space.js"

export const ID = Identifier.make("chi", "ChannelInstall.ID")
export type ID = typeof ID.Type

export const stateLifetimeMinutes = 30

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  provider: Channel.Provider,
  workspace: Schema.String.annotate({
    description: "The provider’s workspace id: Slack team, Linear organization, GitHub installation.",
  }),
  name: Schema.String.annotate({ description: "The workspace name, or the GitHub account login." }),
  installedBy: Schema.NullOr(Schema.Struct({ id: Auth.UserID, name: Schema.String })),
  defaultSpace: Schema.NullOr(Schema.Struct({ id: Space.ID, name: Schema.String })).annotate({
    description:
      "Where messages from places with no mapping go. Without it, or when it is archived, the oldest active space.",
  }),
  canUpdate: Schema.Boolean.annotate({ description: "The caller installed it, or is an admin." }),
  createdAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "ChannelInstall.Info",
  description: "The link between the organization and one provider workspace. Ren never returns its secret.",
})

export interface ListInput extends Schema.Schema.Type<typeof ListInput> {}
export const ListInput = Schema.Struct({ ...Pagination.fields(50) }).annotate({
  identifier: "ChannelInstall.ListInput",
})

const Page = Pagination.Page(Info).annotate({ identifier: "ChannelInstall.Page" })

export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
export const UpdateInput = Schema.Struct({
  defaultSpaceId: Schema.NullOr(Space.ID).annotate({
    description: "A space the caller is a member of, or null for the oldest active space.",
  }),
}).annotate({ identifier: "ChannelInstall.UpdateInput" })

export interface RemoveInput extends Schema.Schema.Type<typeof RemoveInput> {}
export const RemoveInput = Schema.Struct({}).annotate({ identifier: "ChannelInstall.RemoveInput" })

export interface StartInput extends Schema.Schema.Type<typeof StartInput> {}
export const StartInput = Schema.Struct({
  provider: Channel.Provider,
  existing: Schema.optional(Schema.Boolean).annotate({
    description:
      "Connect an installation that already exists on the provider, instead of installing again. Only GitHub supports it.",
  }),
  workspace: Schema.optional(Schema.String).annotate({
    description: "With existing: the installation the person picked from the choices Ren offered.",
  }),
}).annotate({
  identifier: "ChannelInstall.StartInput",
})

export interface Choice extends Schema.Schema.Type<typeof Choice> {}
export const Choice = Schema.Struct({ workspace: Schema.String, name: Schema.String }).annotate({
  identifier: "ChannelInstall.Choice",
})

export interface RequestConnectInput extends Schema.Schema.Type<typeof RequestConnectInput> {}
export const RequestConnectInput = Schema.Struct({
  provider: Channel.Provider,
  agentId: Schema.optional(
    Agent.ID.annotate({ description: "The agent of this chat’s space that the linked places reach. Without it, Ren." }),
  ),
  triggers: Schema.optional(
    Schema.Array(Channel.TriggerSetting).annotate({
      description: "The provider’s triggers to turn on for the linked places. Without it, none.",
    }),
  ),
}).annotate({ identifier: "ChannelInstall.RequestConnectInput" })

export interface ConnectRequest extends Schema.Schema.Type<typeof ConnectRequest> {}
export const ConnectRequest = Schema.Struct({
  provider: Channel.Provider,
  spaceId: Space.ID,
  agentId: Schema.optionalKey(Agent.ID),
  triggers: Schema.Array(Channel.TriggerSetting),
}).annotate({
  identifier: "ChannelInstall.ConnectRequest",
  description:
    "What the chat’s card links: the provider, the space, and the agent and triggers of the places the person picks.",
})

export interface ProviderInfo extends Schema.Schema.Type<typeof ProviderInfo> {}
export const ProviderInfo = Schema.Struct({
  id: Channel.Provider,
  title: Schema.String,
  triggers: Schema.Array(Channel.Trigger),
}).annotate({
  identifier: "ChannelInstall.ProviderInfo",
  description: "A provider that this Ren server can install.",
})

export const ProviderInfos = Schema.Struct({ items: Schema.Array(ProviderInfo) }).annotate({
  identifier: "ChannelInstall.ProviderInfos",
})

export const definition = Primitive.define({
  name: "channel-install",
  plural: "channel-installs",
  id: ID,
  info: Info,
  list: { input: ListInput, page: Page },
  update: { input: UpdateInput, result: Info },
  actions: { remove: { input: RemoveInput, result: Info } },
})
