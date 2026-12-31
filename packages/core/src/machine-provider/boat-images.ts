export * as BoatImages from "./boat-images.js"

import type { Packages } from "@ren/schema/packages"
import { Duration, Effect, Option, Schema } from "effect"
import { MachineProvider } from "../machine-provider.js"
import type { BoatClient } from "./boat-client.js"
import { BoatUsage } from "./boat-usage.js"

const longestBuild = Duration.hours(2)

const scriptFile = "/tmp/ren-build.sh"

const ended: ReadonlySet<string> = new Set(["archiving", "archived", "error", "cancelled"])

const quote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`

const root = (command: string): Packages.Step => ({ command, user: "root" })
const user = (command: string): Packages.Step => ({ command, user: "user" })

const sdk = "/home/user/Android/Sdk"
const java = "/usr/lib/jvm/java-17-openjdk-amd64"
const tools = `${sdk}/cmdline-tools/latest/bin`
const systemImage = "system-images;android-34;google_apis;x86_64"
const toolsArchive = {
  url: "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip",
  sha256: "2d2d50857e4eb553af5a6dc3ad507a17adf43d115264b1afc116f95c92e5e258",
}
const environment = [
  `JAVA_HOME=${java}`,
  `ANDROID_HOME=${sdk}`,
  `ANDROID_SDK_ROOT=${sdk}`,
  `PATH=${tools}:${sdk}/platform-tools:${sdk}/emulator:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
]

// oxlint-disable-next-line ren/no-comments -- What an Android machine has on top of the system image. ren.service reads /etc/ren/environment, so each command of an agent finds the SDK. The last step fails the build when the emulator cannot use KVM.
export const androidSteps: ReadonlyArray<Packages.Step> = [
  root("apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y openjdk-17-jdk-headless unzip"),
  root("test -c /dev/kvm && usermod --append --groups kvm user"),
  root(`mkdir -p /etc/ren && printf '%s\\n' ${environment.map(quote).join(" ")} >/etc/ren/environment`),
  user(
    [
      `curl -fsSL -o /tmp/android-tools.zip ${toolsArchive.url}`,
      `echo '${toolsArchive.sha256}  /tmp/android-tools.zip' | sha256sum -c -`,
      `rm -rf ${sdk}/cmdline-tools`,
      `mkdir -p ${sdk}/cmdline-tools`,
      `unzip -q /tmp/android-tools.zip -d ${sdk}/cmdline-tools`,
      `mv ${sdk}/cmdline-tools/cmdline-tools ${sdk}/cmdline-tools/latest`,
      "rm /tmp/android-tools.zip",
    ].join(" && "),
  ),
  user(
    [
      `export JAVA_HOME=${java} ANDROID_HOME=${sdk}`,
      `(yes || true) | ${tools}/sdkmanager --licenses >/dev/null`,
      `${tools}/sdkmanager platform-tools emulator 'platforms;android-36' 'build-tools;36.0.0' '${systemImage}'`,
      `echo no | ${tools}/avdmanager create avd --force -n ren -k '${systemImage}' -d pixel_6`,
    ].join(" && "),
  ),
  user(`${sdk}/emulator/emulator -accel-check`),
]

// oxlint-disable-next-line ren/no-comments -- The service of the system image waits for a machine's variables. A build has none, so it stops the service, and leaves no boot error for the machines that start from it.
export const scriptOf = (steps: ReadonlyArray<Packages.Step>) =>
  [
    "set -euo pipefail",
    "sudo systemctl stop ren.service 2>/dev/null || true",
    ...steps.map((step) => `sudo -H -u ${step.user} bash -l -c ${quote(step.command)}`),
    "sudo rm -f /home/user/.ren/boot.error /home/user/.ren/boot.error.next",
    "sync",
    "",
  ].join("\n")

const Started = Schema.fromJsonString(
  Schema.Struct({
    sandboxId: Schema.NonEmptyString,
    image: Schema.NonEmptyString,
    system: Schema.NullOr(Schema.String),
  }),
)
type Started = typeof Started.Type

const failed = (error: { readonly message: string }) => new MachineProvider.Failed({ message: error.message })

const building = (started: Started): MachineProvider.BuildState => ({
  _tag: "Building",
  id: Schema.encodeSync(Started)(started),
})

// oxlint-disable-next-line ren/no-comments -- An image is a saved snapshot of a machine that ran the build's script. A build that another call started under the same name goes on.
export const start = Effect.fn("BoatImages.start")(function* (
  client: BoatClient.Client,
  input: {
    readonly owner: string
    readonly image: string
    readonly system: Option.Option<string>
    readonly size: BoatClient.Size
    readonly script: string
  },
) {
  const system = Option.getOrNull(input.system)
  const existing = yield* client.snapshot(input.image)
  if (Option.exists(existing, (snapshot) => snapshot.status === "ready"))
    return { _tag: "Ready", image: input.image, system } satisfies MachineProvider.BuildState
  const builder = (yield* client.list(`${BoatUsage.label.build}=${input.image}`)).find(
    (sandbox) => !ended.has(sandbox.state),
  )
  if (builder) return building({ sandboxId: builder.id, image: input.image, system })
  const created = yield* client.create({
    type: input.size,
    ttlSeconds: Duration.toSeconds(longestBuild),
    noEnv: true,
    labels: { [BoatUsage.label.owner]: input.owner, [BoatUsage.label.build]: input.image },
    files: [{ path: scriptFile, content: input.script }],
    setupScript: `bash ${scriptFile}`,
    ...Option.match(input.system, { onNone: () => ({}), onSome: (from) => ({ from }) }),
  })
  return building({ sandboxId: created.sandbox.id, image: input.image, system })
}, Effect.mapError(failed))

// oxlint-disable-next-line ren/no-comments -- Why a build ended without an image, or none while it can still end well.
const failureOf = (builder: BoatClient.Sandbox) => {
  if (builder.setupStatus === "failed")
    return Option.some(builder.setupError ?? "The build failed, and Boat gave no reason")
  if (ended.has(builder.state))
    return Option.some(`The machine of this build stopped before the end: ${builder.error ?? `it is ${builder.state}`}`)
  return Option.none()
}

export const status = Effect.fn("BoatImages.status")(function* (client: BoatClient.Client, id: string) {
  const build = yield* Schema.decodeUnknownEffect(Started)(id)
  const endsAs = (state: MachineProvider.BuildState) =>
    client.remove(build.sandboxId).pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          `The build machine ${build.sandboxId} at Boat was not deleted; it stops ${Duration.format(longestBuild)} after its start`,
          error,
        ),
      ),
      Effect.as(state),
    )
  const snapshot = Option.getOrUndefined(yield* client.snapshot(build.image))
  if (snapshot?.status === "ready") return yield* endsAs({ _tag: "Ready", image: build.image, system: build.system })
  if (snapshot?.status === "saving") return building(build)
  if (snapshot?.sourceSandboxId === build.sandboxId)
    return yield* endsAs({
      _tag: "Failed",
      reason: `Boat could not save the image: ${snapshot.error ?? "it gave no reason"}`,
    })
  const builder = Option.getOrUndefined(yield* client.get(build.sandboxId))
  if (!builder)
    return {
      _tag: "Failed",
      reason: "Boat no longer has the machine of this build; save the template again",
    } satisfies MachineProvider.BuildState
  const failure = failureOf(builder)
  if (Option.isSome(failure)) return yield* endsAs({ _tag: "Failed", reason: failure.value })
  if (builder.setupStatus === "done") yield* client.save(build.sandboxId, build.image)
  return building(build)
}, Effect.mapError(failed))
