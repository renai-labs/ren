export * as ModelProviders from "./model-providers.js"

import type { ProviderEditor } from "@opencode/plugin/effect/provider"
import { Model } from "@opencode/core/model"
import { Variant } from "@opencode/core/variant"
import { Provider } from "@opencode/schema/provider"
import type { Models } from "@ren/schema/models"
import type { Types } from "effect"
import { ClaudeAgent } from "./claude-agent.js"

const protocols = {
  "anthropic-messages": { canonical: Provider.ID.make("anthropic"), package: "@opencode/ai/providers/anthropic" },
  "openai-responses": { canonical: Provider.ID.make("openai"), package: "@opencode/ai/providers/openai" },
  "openai-chat": { package: "@opencode/ai/providers/openai-compatible" },
  "openai-images": { package: "@opencode/ai/providers/openai-compatible/images" },
  "openai-transcription": { package: "@opencode/ai/providers/openai-compatible" },
  "openai-decisions": { package: "@opencode/ai/providers/openai-compatible" },
  "openai-speech": { package: "@opencode/ai/providers/openai-compatible" },
  "openai-realtime": { package: "@opencode/ai/providers/openai-compatible" },
  "openai-video": { package: "@opencode/ai/providers/openai-compatible" },
} satisfies Record<Models.ModelProtocol, { readonly canonical?: Provider.ID; readonly package: string }>

const supportedTypes = new Set<Models.Type>(["chat", "image", "transcription", "decision"])

const applyClient = (info: Types.DeepMutable<Model.Info>, client: NonNullable<Models.Info["client"]>) => {
  if (client.effortUpdates === false) info.compatibility = { ...info.compatibility, supportsEffortUpdates: false }
  if (client.compaction) info.settings = { ...info.settings, compaction: { type: client.compaction } }
  if (client.cost === false) info.cost = []
}

const runtimes = {
  http: (endpointId: string, model: Models.Info) => {
    const own: { readonly canonical?: Provider.ID; readonly package: string } = protocols[model.protocol]
    return {
      ...own,
      variants: Variant.resolve(
        {
          ...Model.Info.default(Provider.ID.make(endpointId), Model.ID.make(model.id)),
          package: own.package,
          ...(model.limit && { limit: model.limit }),
        },
        model.efforts ? [{ type: "effort", values: model.efforts }] : [],
      ),
    }
  },
  // oxlint-disable-next-line ren/no-comments -- OpenCode picks the title model by family (Model.small); its own Claude provider marks Haiku the same way.
  claude: (_endpointId: string, model: Models.Info) => ({
    ...ClaudeAgent.runtime,
    variants: (model.efforts ?? []).map((effort) => ({ id: Model.VariantID.make(effort), settings: { effort } })),
    ...(model.id.includes("haiku") && { family: Model.Family.make("claude-haiku") }),
  }),
}

export const apply = (editor: ProviderEditor, endpoints: ReadonlyArray<Models.Endpoint>) => {
  if (endpoints.length > 0)
    for (const record of editor.list())
      if (!endpoints.some((endpoint) => endpoint.id === record.provider.id)) editor.remove(record.provider.id)
  for (const endpoint of endpoints) {
    const protocol: { readonly canonical?: Provider.ID; readonly package: string } = protocols[endpoint.protocol]
    editor.update(endpoint.id, (provider) => {
      provider.activation = "enabled"
      if (endpoint.name) provider.name = endpoint.name
      provider.package = protocol.package
      provider.settings = {
        ...provider.settings,
        baseURL: endpoint.baseUrl,
        transport: "http",
        ...(endpoint.keyHeader && { keyHeader: endpoint.keyHeader }),
      }
      if (protocol.canonical) provider.canonical = protocol.canonical
      if (endpoint.headers) provider.headers = { ...provider.headers, ...endpoint.headers }
    })
    const supported = endpoint.models.filter((model) => supportedTypes.has(model.type))
    const listed = new Set(supported.map((model) => model.id))
    for (const id of editor.get(endpoint.id)?.models.keys() ?? [])
      if (!listed.has(id)) editor.models.remove(endpoint.id, id)
    for (const model of supported) {
      // oxlint-disable-next-line ren/no-comments -- OpenCode calls a model with its own package before its provider's (core/src/model.ts:142).
      const runtime: {
        readonly package: string
        readonly canonical?: Provider.ID
        readonly family?: Model.Family
        readonly variants: Model.Info["variants"]
      } = runtimes[model.runtime ?? "http"](endpoint.id, model)
      editor.models.update(endpoint.id, Model.ID.make(model.id), (info) => {
        info.modelID = Model.ID.make(model.gateway ?? model.id)
        info.type = model.type
        info.package = runtime.package
        info.canonical = model.type !== "chat" ? undefined : runtime.canonical
        if (runtime.family) info.family = runtime.family
        if (model.name) info.name = model.name
        if (model.input) info.capabilities.input = [...model.input]
        if (model.limit) info.limit = { ...info.limit, ...model.limit }
        if (model.client) applyClient(info, model.client)
        info.variants = [...runtime.variants]
      })
    }
  }
}
