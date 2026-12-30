import { Machines } from "@ren/core/machines"
import { MachineTemplates } from "@ren/core/machine-templates"
import { Effect, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const MachineTemplateHandler = HttpApiBuilder.group(Api, "environment-template", (handlers) =>
  Effect.gen(function* () {
    const templates = yield* MachineTemplates.Service
    return handlers
      .handle("environment-template.list", Primitive.list(templates.list))
      .handle("environment-template.get", Primitive.get(templates.get))
      .handle("environment-template.create", Primitive.create(templates.create))
      .handle("environment-template.update", Primitive.update(templates.update))
      .handle("environment-template.archive", Primitive.archive(templates.archive))
      .handle("environment-template.retryBuild", Primitive.action(templates.retryBuild))
      .handle("environment-template.affectedSpaces", Primitive.action(templates.affectedSpaces))
  }),
)

export const MachineTemplatePreviewHandler = HttpApiBuilder.group(Api, "machineTemplate", (handlers) =>
  Effect.gen(function* () {
    const templates = yield* MachineTemplates.Service
    return handlers.handle("machineTemplate.previewUpdate", (request) =>
      Effect.flatMap(Primitive.currentActor, (actor) =>
        templates.previewUpdate(actor, request.params.id, request.payload),
      ).pipe(
        Effect.catchTags(
          Struct.pick(Primitive.failures, ["Primitive.NotFound", "Primitive.Forbidden", "Primitive.Invalid"]),
        ),
      ),
    )
  }),
)

export const MachineProviderHandler = HttpApiBuilder.group(Api, "environmentProvider", (handlers) =>
  Effect.gen(function* () {
    const registry = yield* Machines.Registry
    return handlers
      .handle("environmentProvider.list", () =>
        Effect.succeed(Machines.hands(registry).map((provider) => provider.info)),
      )
      .handle("environmentProvider.brains", () =>
        Effect.succeed(Machines.brains(registry).map((provider) => provider.info)),
      )
  }),
)
