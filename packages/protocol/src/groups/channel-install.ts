import { ChannelInstall } from "@ren/schema/channel-install"
import { ChannelMapping } from "@ren/schema/channel-mapping"
import { ChannelPlace } from "@ren/schema/channel-place"
import { WriteResult } from "@ren/schema/write-result"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError, UnavailableError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

export const ChannelInstallGroup = Primitive.group(ChannelInstall.definition, "sdk", [
  Primitive.list(ChannelInstall.definition).annotateMerge(
    OpenApi.annotations({ description: "List the organization's Slack and GitHub installs." }),
  ),
  Primitive.update(ChannelInstall.definition),
  Primitive.action(ChannelInstall.definition, "remove"),
])

export const ChannelMappingGroup = Primitive.group(ChannelMapping.definition, "sdk", [
  Primitive.list(ChannelMapping.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List which Slack channels and GitHub repositories are linked to which space, with the person Ren runs unknown senders as.",
    }),
  ),
  Primitive.create(ChannelMapping.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Link a Slack channel or a GitHub repository to a space, after a person's yes. Each place links to one space. A Slack channel must have Ren invited (/invite @Ren) before it can be found or heard.",
    }),
  ),
  Primitive.action(ChannelMapping.definition, "remove").annotateMerge(
    OpenApi.annotations({
      description: "Unlink a Slack channel or a GitHub repository from its space, after a person's yes.",
    }),
  ),
])

export const ChannelConnectGroup = HttpApiGroup.make("channel-connect")
  .add(
    HttpApiEndpoint.get("channel-provider.list", "/channel-providers", {
      success: ChannelInstall.ProviderInfos,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "channel-provider.list",
        summary: "List channel providers",
        description: "Return the providers that this Ren server can install: Slack, Linear or GitHub.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("channel-install.start", "/channel-installs/start", {
      payload: ChannelInstall.StartInput,
      success: WriteResult.Redirect,
      error: [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "channel-install.start",
        summary: "Start a channel install",
        description:
          "Return the address of the provider’s install page. The provider sends the person back to Ren, which stores the install. An organization has at most one install per provider.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("channel-install.request-connect", "/channel-installs/request-connect", {
      payload: ChannelInstall.RequestConnectInput,
      success: ChannelInstall.ConnectRequest,
      error: [NotFoundError, ForbiddenError, InvalidRequestError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "channel-install.request-connect",
        summary: "Ask the person to link a channel",
        description:
          "Show the person a card in this chat that connects the provider when the organization has no install, then lets them pick the places to link to this chat’s space, with the agent and triggers given here. Call it for a channel that a template declares when the install was chat only, or when the person asks to link a channel. Only an agent in a chat can call it. When they link one, their next message says so.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("channel-place.list", "/channel-places", {
      query: ChannelPlace.ListInput,
      success: ChannelPlace.Page,
      error: [NotFoundError, UnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "channel-place.list",
        summary: "List channel places",
        description:
          "Return one page of the places that an install reaches, sorted by name, each with its mapping: Slack channels, Linear projects or GitHub repositories. Ren reads them from the provider.",
      }),
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "channel-connect" }))
