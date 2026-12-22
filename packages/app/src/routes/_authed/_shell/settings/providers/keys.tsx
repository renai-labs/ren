import { RenInference } from "@ren/schema/ren-inference"
import { createFileRoute } from "@tanstack/react-router"
import { Schema } from "effect"
import { InferenceKeysPage } from "../../../../../features/inference-keys/inference-keys-page.js"
import { Loader } from "../../../../../lib/loader.js"
import { Routing } from "../../../../../lib/routing.js"

export const Route = createFileRoute("/_authed/_shell/settings/providers/keys")({
  head: () => ({ meta: [{ title: "Inference keys · Ren" }] }),
  validateSearch: Routing.search({
    key: Routing.text,
    status: Routing.choice("active", "all"),
    period: Schema.optional(RenInference.Period),
    q: Routing.text,
  }),
  loaderDeps: (options) => ({ period: options.search.period ?? "30d" }),
  loader: (options) => {
    const api = options.context.api["ren-inference"]
    Loader.start(
      options.context.queryClient.query(api.key.list.queryOptions()),
      options.context.queryClient.query(api.key.usage.queryOptions({ period: options.deps.period })),
    )
  },
  component: InferenceKeysPage,
})
