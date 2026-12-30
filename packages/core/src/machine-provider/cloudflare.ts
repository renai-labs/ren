export * as Cloudflare from "./cloudflare.js"

import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Config, Effect, Option, Schema } from "effect"
import { BrainClient } from "../brain-client.js"
import { MachineProvider } from "../machine-provider.js"
import { Setting } from "../setting.js"
import { CloudflareUsage } from "./cloudflare-usage.js"

const Binding = Schema.Struct({ brainId: Brain.ID, organizationId: Auth.OrganizationID })

// oxlint-disable-next-line ren/no-comments -- A brain is a Durable Object: Cloudflare starts it at the first call, under the brain's id. So Ren makes nothing here, and the generation is only in the tokens.
export const provider = Effect.gen(function* () {
  const url = (yield* Setting.renamed({ name: "BRAIN_OBJECT_URL", old: "CELL_URL" }, Config.URL)).origin
  const client = yield* BrainClient.Service
  const usage = yield* CloudflareUsage.make
  return MachineProvider.make({
    id: MachineProvider.ID.make("cloudflare"),
    title: "Cloudflare",
    description:
      "Each chat’s brain is a Durable Object that costs nothing while it sleeps. Its tools run on a separate hand.",
    config: Schema.Struct({}),
    binding: Binding,
    life: {
      _tag: "OnDemand",
      address: (labels) =>
        Schema.decodeUnknownEffect(Brain.ID)(labels.id).pipe(
          Effect.map((brainId) => ({ binding: { brainId, organizationId: labels.organizationId }, url })),
          Effect.mapError((error) => new MachineProvider.Failed({ message: error.message })),
        ),
      erase: (binding, retired) =>
        client.object({ ...binding, generation: retired.nextGeneration, url, keyIds: [], egress: false }).pipe(
          Effect.flatMap((api) => api.object["object.erase"]({ payload: retired })),
          Effect.timeout("30 seconds"),
          Effect.mapError(
            (error) =>
              new MachineProvider.Failed({ message: `Brain ${binding.brainId} was not erased: ${error.message}` }),
          ),
        ),
    },
    brain: { _tag: "NeedsHand" },
    egress: ["CredentialRequests"],
    canMount: false,
    ...(Option.isSome(usage) && { usage: usage.value }),
  })
})
