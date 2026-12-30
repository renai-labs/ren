export * as Deployment from "./deployment.js"

import { Telemetry } from "@ren/telemetry/telemetry"
import { Config, Context, Effect } from "effect"

export const resource = Config.all({
  version: Config.String("REN_VERSION").pipe(Config.withDefault("development")),
  environment: Config.String("REN_DEPLOYMENT").pipe(Config.withDefault("development")),
}).pipe(
  Config.map((config): Telemetry.Resource => ({
    serviceName: "ren-server",
    serviceVersion: config.version,
    attributes: { "deployment.environment.name": config.environment },
  })),
)

export const telemetry = Effect.all({ resource, targets: Telemetry.targets }).pipe(
  Effect.map((found) => ({ resource: found.resource, ...found.targets })),
)

export const MachineTelemetry = Context.Reference<Readonly<Record<string, string>>>(
  "@ren/core/Deployment/MachineTelemetry",
  { defaultValue: () => ({}) },
)

export const machineVariables = Effect.gen(function* () {
  const server = yield* resource
  const vendor = yield* MachineTelemetry
  return (tenant: Readonly<Record<string, string>>) => ({
    ...vendor,
    ...Telemetry.variables({ ...server.attributes, ...tenant }),
  })
})

// oxlint-disable-next-line ren/no-comments -- Where machines reach this Ren; none for a Ren that machines do not call.
export const renUrl = Config.option(Config.String("REN_URL"))

// oxlint-disable-next-line ren/no-comments -- Where people's own computers keep their line to Ren open. Not set: nobody can connect a device.
export const deviceRelay = Config.option(Config.Literals(["cloudflare", "server"], "DEVICE_RELAY"))
