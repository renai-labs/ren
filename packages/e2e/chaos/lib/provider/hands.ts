export * as ChaosHands from "./hands.js"

import { MachineProvider } from "@ren/core/machine-provider"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Config, Effect, Schema } from "effect"

const File = Schema.Record(Schema.String, Schema.Struct({ url: Schema.String, generation: Schema.Int }))

export const fileVariable = "CHAOS_ENVIRONMENTS_FILE"

export const providerId = MachineProvider.ID.make("chaos")

const provider = Effect.gen(function* () {
  const path = yield* Config.String(fileVariable)
  const read = Effect.promise(() => Bun.file(path).json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(File)),
    Effect.orDie,
  )
  return MachineProvider.make({
    id: providerId,
    title: "Chaos",
    usage: [{ _tag: "Unmetered", part: "Test", reason: "It runs on the machine that runs the tests" }],
    description: "The chaos lane’s containers, behind its fault proxies.",
    egress: [],
    canMount: false,
    config: Schema.Struct({ environmentTemplateId: MachineTemplate.ID }),
    binding: Schema.Struct({ environmentTemplateId: MachineTemplate.ID, generation: Schema.Int }),
    hand: { root: yield* Config.String("ENVIRONMENT_DIRECTORY").pipe(Config.withDefault("/workspace")), hosts: [] },
    life: {
      _tag: "Managed",
      create: (input) =>
        Effect.flatMap(read, (file) => {
          const entry = file[input.config.environmentTemplateId]
          return entry
            ? Effect.succeed({
                binding: { environmentTemplateId: input.config.environmentTemplateId, generation: entry.generation },
                url: entry.url,
              })
            : Effect.fail(
                new MachineProvider.Failed({ message: `No chaos container of ${input.config.environmentTemplateId}` }),
              )
        }),
      resume: (binding) =>
        Effect.flatMap(read, (file) => {
          const entry = file[binding.environmentTemplateId]
          return entry && entry.generation === binding.generation
            ? Effect.succeed({ url: entry.url })
            : Effect.fail(
                new MachineProvider.Gone({
                  message: `The chaos container of ${binding.environmentTemplateId} was replaced`,
                }),
              )
        }),
      destroy: () => Effect.void,
      status: (binding) =>
        Effect.map(read, (file) =>
          file[binding.environmentTemplateId]?.generation === binding.generation
            ? ("running" as const)
            : ("gone" as const),
        ),
      list: Effect.succeed([]),
    },
  })
})

export const providers = [provider]
