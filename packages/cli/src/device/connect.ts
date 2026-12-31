export * as DeviceConnect from "./connect.js"

import { Device } from "@ren/schema/device"
import type { DeviceProcess } from "@ren/schema/device-process"
import { DateTime, Effect, Option, Redacted, Schedule, Schema } from "effect"
import type { Command } from "effect/cli"
import { HttpClient, HttpClientRequest } from "effect/http"
import { hostname } from "node:os"
import { resolve } from "node:path"
import { Connection } from "../services/connection.js"
import { Output } from "../services/output.js"
import type { DeviceCommands } from "./commands.js"
import { DeviceProgramFile } from "./program.js"
import { DeviceRun } from "./run.js"

const systems: Readonly<Record<string, Device.Os>> = { darwin: "macos", linux: "linux" }

const Connected = Schema.Struct({ deviceId: Device.ID, name: Schema.String, organization: Schema.String })

const every = Schedule.spaced("2 seconds")

// oxlint-disable-next-line ren/no-comments -- Another person picks the names in the answer. A control character in one could write over the question that this person has to check.
const printable = (text: string) => text.replaceAll(/\p{C}/gu, "")

const expired = new Output.Failure({
  message: "The code expired after 10 minutes.\nRun ren device connect again for a new code.",
})

const nameOf = (os: Device.Os) =>
  (os === "macos"
    ? Effect.promise(() => Bun.$`scutil --get ComputerName`.nothrow().quiet().text()).pipe(
        Effect.map((name) => printable(name).trim() || hostname()),
      )
    : Effect.sync(hostname)
  ).pipe(Effect.map((name) => name.slice(0, Device.maximumNameLength).trim()))

const leave = Effect.fn("DeviceConnect.leave")(function* (stored: DeviceProcess.StoredDevice) {
  const output = yield* Output.Service
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  yield* HttpClientRequest.post(new URL("/device/leave", stored.url)).pipe(
    HttpClientRequest.bearerToken(stored.deviceToken),
    http.execute,
    Effect.timeout("5 seconds"),
    // oxlint-disable-next-line ren/no-comments -- 401: Ren does not have this device any more.
    Effect.catchIf(
      (error) => error._tag === "HttpClientError" && error.response?.status === 401,
      () => Effect.void,
    ),
    Effect.retry({ schedule: Schedule.spaced("1 second"), times: 2 }),
    Effect.catch(() =>
      output.diagnostic(
        `Ren could not be told, so ${stored.name ?? "the computer from before"} can still be in the list. Remove it in ${new URL("settings/machines", stored.url).href}`,
      ),
    ),
  )
})

const claim = Effect.fn("DeviceConnect.claim")(function* (client: Connection.Client, pairing: Device.Pairing) {
  const secret = Redacted.make(pairing.secret)
  const claimed = yield* client.devicePairingStart.claim({ id: pairing.id, secret }).pipe(
    // oxlint-disable-next-line ren/no-comments -- A computer that just woke, or a restart of Ren, does not end the wait.
    Effect.retry({ schedule: every, while: (error) => error._tag !== "NotFoundError" }),
    Effect.repeat({ schedule: every, while: (answer) => answer.status === "waiting" }),
    Effect.timeoutOrElse({
      duration: DateTime.distance(yield* DateTime.now, DateTime.add(pairing.expiresAt, { minutes: 1 })),
      orElse: () => Effect.fail(expired),
    }),
  )
  if (claimed.status === "approved") return claimed
  if (claimed.status === "denied")
    return yield* new Output.Failure({ message: "This computer was denied in the browser." })
  return yield* expired
})

const pair = Effect.fn("DeviceConnect.pair")(function* (
  input: { readonly noBrowser: boolean },
  computer: { readonly os: Device.Os; readonly arch: Device.Arch },
  client: Connection.Client,
  server: URL,
) {
  const output = yield* Output.Service
  if (!output.interactive || !process.stderr.isTTY)
    return yield* new Output.Failure({
      message: "Run ren device connect in a terminal: a person has to compare the code and confirm.",
    })
  const pairing = yield* client.devicePairingStart.start({ name: yield* nameOf(computer.os), ...computer })
  yield* output.diagnostic(
    `To connect this computer, check this code in your browser:\n\n    ${pairing.code}\n\n${input.noBrowser ? `Open ${pairing.approveUrl}` : `Opening ${pairing.approveUrl.split("#").at(0)}. If no page opens, go there and enter the code.`}\nThe code works for 10 minutes. Waiting…\n`,
  )
  if (!input.noBrowser)
    yield* Effect.try(() =>
      Bun.spawn([process.platform === "darwin" ? "open" : "xdg-open", pairing.approveUrl], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }).unref(),
    ).pipe(Effect.ignore)
  const claimed = yield* claim(client, pairing)
  const name = printable(claimed.deviceName)
  const organization = printable(claimed.organizationName)
  const device = {
    deviceId: claimed.deviceId,
    deviceToken: claimed.deviceToken,
    url: server.origin,
    name,
    organization,
  }
  const previous = yield* Effect.gen(function* () {
    yield* output.diagnostic(
      `✓ Approved in the browser\n\n  Organization   ${organization}\n  Computer       ${name}\n  Signed in as   ${printable(claimed.approvedBy)}\n`,
    )
    if (!(yield* output.agree("Is this right?")))
      return yield* new Output.Failure({ message: "This computer is not connected." })
    const before = yield* DeviceProgramFile.device
    yield* DeviceProgramFile.store(device)
    return before
  }).pipe(Effect.onError(() => leave(device)))
  // oxlint-disable-next-line ren/no-comments -- One computer is one device: the new connection replaces the one before.
  if (Option.isSome(previous)) yield* leave(previous.value)
  yield* output.result(
    Connected,
    { deviceId: claimed.deviceId, name, organization },
    `✓ ${name} was added to ${organization}\n\n  Spaces   Personal\n\nChange spaces: ${new URL("settings/machines", pairing.approveUrl).href}`,
  )
  return device
})

export const connect = Effect.fn("DeviceConnect.connect")(function* (
  input: Command.Command.Config.Infer<typeof DeviceCommands.connectOptions>,
) {
  const connection = yield* Connection.Service
  const output = yield* Output.Service
  if (process.getuid?.() === 0)
    return yield* new Output.Failure({
      message: "Don’t run this as root.\nChats would get full control of this computer. Run it again without sudo.",
    })
  const os = systems[process.platform]
  const arch = Option.getOrUndefined(Schema.decodeUnknownOption(Device.Arch)(process.arch))
  if (!os || !arch)
    return yield* new Output.Failure({ message: "Ren connects computers with macOS or Linux, on arm64 or x64." })
  const server = yield* connection.server
  const client = yield* connection.connect()
  yield* DeviceProgramFile.refusePlain(server)
  yield* DeviceProgramFile.prepare
  yield* DeviceProgramFile.alone
  yield* DeviceProgramFile.clean
  const computer = { os, arch }
  const known = Option.filter(yield* DeviceProgramFile.device, (found) => found.url === server.origin)
  const device = Option.isSome(known) && !input.newCode ? known.value : yield* pair(input, computer, client, server)
  if (Option.isSome(known) && !input.newCode && device.name && device.organization)
    yield* output.diagnostic(
      `  Organization   ${printable(device.organization)}\n  Computer       ${printable(device.name)}\n`,
    )
  const root = Option.map(input.root, (folder) => resolve(folder))
  const asDevice = yield* connection.connect(Redacted.value(device.deviceToken))
  yield* output.diagnostic(yield* DeviceRun.run({ client: asDevice, computer, root }))
}, Effect.scoped)
