import { Channel } from "@ren/schema/channel"
import { createFileRoute, notFound, redirect } from "@tanstack/react-router"
import { Schema } from "effect"
import { ChannelProviderPage } from "../../../../../features/channels/channel-provider-page.js"
import { resetSession } from "../../../../../lib/chat.js"
import { errorMessage } from "../../../../../lib/errors.js"
import { Channels } from "../../../../../lib/channels.js"
import { Loader } from "../../../../../lib/loader.js"
import { RewardToasts } from "../../../../../lib/reward-toasts.js"

export const Route = createFileRoute("/_authed/_shell/settings/channels/$provider")({
  head: () => ({ meta: [{ title: "Channels · Ren" }] }),
  params: {
    parse: (params) => {
      if (!Schema.is(Channel.Provider)(params.provider)) throw notFound()
      return { provider: params.provider }
    },
  },
  validateSearch: Schema.toStandardSchemaV1(
    Schema.Struct({
      installed: Schema.optional(Schema.String),
      error: Schema.optional(Schema.String),
      connect: Schema.optional(Schema.Boolean),
      edit: Schema.optional(Schema.String),
      add: Schema.optional(Schema.Boolean),
      place: Schema.optional(Schema.String),
      q: Schema.optional(Schema.String),
      spaces: Schema.optional(Schema.Array(Schema.String)),
      tab: Schema.optional(Schema.Literals(["repositories", "accounts"])),
      org: Schema.optional(Schema.String),
      linked: Schema.optional(Schema.Boolean),
      denied: Schema.optional(Schema.Boolean),
      choose: Schema.optional(Schema.Array(Schema.Struct({ workspace: Schema.String, name: Schema.String }))),
    }),
  ),
  loaderDeps: (options) => ({
    connect: options.search.connect === true,
    installed: options.search.installed,
    org: options.search.org,
    carried: { tab: options.search.tab, linked: options.search.linked, error: options.search.error },
  }),
  loader: async (options) => {
    const queryClient = options.context.queryClient
    const params = options.params
    const org = options.deps.org
    if (org !== undefined) {
      // ast-grep-ignore: require-loader-start -- the organization must be known before its data loads
      const me = await queryClient.query(options.context.api.me.get.queryOptions())
      const carried = options.deps.carried
      if (me.organization?.id !== org) {
        const switched = await options.context.auth.organization.setActive({ organizationId: org })
        if (switched.error)
          throw redirect({
            to: "/settings/channels/$provider",
            params,
            search: { ...carried, denied: true },
            replace: true,
          })
        resetSession(queryClient)
      }
      throw redirect({ to: "/settings/channels/$provider", params, search: carried, replace: true })
    }
    if (options.deps.installed !== undefined) {
      RewardToasts.announceReturn(options.context)
      throw redirect({ to: "/settings/channels/$provider", params, replace: true })
    }
    Loader.start(
      queryClient.query(options.context.api["channel-connect"]["channel-provider"].list.queryOptions()),
      queryClient.query(Channels.spacesOptions(options.context.client)),
    )
    if (!options.deps.connect) {
      Loader.start(queryClient.query(Channels.installsOptions(options.context.api)))
      return
    }
    // ast-grep-ignore: require-loader-start -- connecting starts only when no install exists yet
    const installs = await queryClient.query(Channels.installsOptions(options.context.api))
    if (installs.items.some((install) => install.provider === params.provider)) return
    const started = await options.context.client["channel-connect"]["channel-install"]
      .start({ provider: params.provider })
      .catch((error: unknown) => {
        throw redirect({
          to: "/settings/channels/$provider",
          params,
          search: { error: errorMessage(error) },
          replace: true,
        })
      })
    RewardToasts.remember(options.context)
    options.context.platform.redirect?.(started.redirectUrl)
  },
  component: ChannelProviderPage,
})
