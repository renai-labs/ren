export * as ModelsStub from "./models-stub.js"

import { Effect } from "effect"
import { Models } from "../../src/models.js"

export const of = (service: Omit<Models.Interface, "keys" | "forgetKey">) =>
  Models.Service.of({
    ...service,
    keys: (brainId, organizationId, spaceId) =>
      Effect.map(service.grant(brainId, organizationId, spaceId), (access) =>
        access.endpoints.map((endpoint) => ({ plugin: endpoint.id, baseUrl: endpoint.baseUrl, key: endpoint.apiKey })),
      ),
    forgetKey: () => Effect.void,
  })
