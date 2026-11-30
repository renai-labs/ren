export * as ModelsStub from "./models-stub.js"

import { Effect } from "effect"
import { Models } from "../../src/models.js"

export const of = (service: Omit<Models.Interface, "brainKeys" | "forgetBrainKey">) =>
  Models.Service.of({
    ...service,
    brainKeys: (brainId, organizationId, spaceId) =>
      Effect.map(service.brainAccess(brainId, organizationId, spaceId), (access) =>
        access.endpoints.map((endpoint) => ({
          backend: endpoint.id,
          baseUrl: endpoint.baseUrl,
          apiKey: endpoint.apiKey,
        })),
      ),
    forgetBrainKey: () => Effect.void,
  })
