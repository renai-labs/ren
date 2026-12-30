import { Machines } from "@ren/core/machines"
import { MachineTemplates } from "@ren/core/machine-templates"
import { OldApi } from "@ren/protocol/old-api"
import { Effect, Layer, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const MachineTemplateHandler = HttpApiBuilder.group(Api, "machine-template", (handlers) =>
  Effect.gen(function* () {
    const templates = yield* MachineTemplates.Service
    return handlers
      .handle("machine-template.list", Primitive.list(templates.list))
      .handle("machine-template.get", Primitive.get(templates.get))
      .handle("machine-template.create", Primitive.create(templates.create))
      .handle("machine-template.update", Primitive.update(templates.update))
      .handle("machine-template.archive", Primitive.archive(templates.archive))
      .handle("machine-template.retryBuild", Primitive.action(templates.retryBuild))
      .handle("machine-template.affectedSpaces", Primitive.action(templates.affectedSpaces))
  }),
)

export const MachineTemplatePreviewHandler = HttpApiBuilder.group(Api, "machineTemplatePreview", (handlers) =>
  Effect.gen(function* () {
    const templates = yield* MachineTemplates.Service
    return handlers.handle("machineTemplatePreview.update", (request) =>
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

export const MachineProviderHandler = HttpApiBuilder.group(Api, "machineProvider", (handlers) =>
  Effect.gen(function* () {
    const registry = yield* Machines.Registry
    return handlers
      .handle("machineProvider.list", () => Effect.succeed(Machines.hands(registry).map((provider) => provider.info)))
      .handle("machineProvider.brains", () =>
        Effect.succeed(Machines.brains(registry).map((provider) => provider.info)),
      )
  }),
)

export const OldNamesHandler = Layer.mergeAll(
  HttpApiBuilder.group(OldApi, "environment-template", (handlers) =>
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
  ),
  HttpApiBuilder.group(OldApi, "environmentProvider", (handlers) =>
    Effect.gen(function* () {
      const registry = yield* Machines.Registry
      return handlers.handle("environmentProvider.list", () =>
        Effect.succeed(Machines.hands(registry).map((provider) => provider.info)),
      )
    }),
  ),
)
