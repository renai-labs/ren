export * as Bundle from "./bundle.js"

import { Schema } from "effect"
import { Device } from "./device.js"

// oxlint-disable-next-line ren/no-comments -- What a machine downloads: start.js and the forwarder, the npm packages, the claude program, and the brain's and the executor's own sources.
export const Kind = Schema.Literals(["starter", "dependencies", "claude", "brain", "executor"]).annotate({
  identifier: "Bundle.Kind",
})
export type Kind = typeof Kind.Type

export const kinds = Kind.literals

export const legacy = ["dependencies", "brain", "executor"] as const

export const complete = (parts: ReadonlyArray<Pick<Info, "kind">>, expected: ReadonlyArray<Kind>) =>
  parts.length === expected.length && expected.every((kind) => parts.some((part) => part.kind === kind))

export const Version = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/)).annotate({
  identifier: "Bundle.Version",
  description: "The hash of the bundle’s files.",
})

const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  kind: Kind,
  version: Version,
  sha256: Sha256.annotate({
    description: "The SHA-256 of the archive, which a machine checks before it unpacks it.",
  }),
}).annotate({ identifier: "Bundle.Info" })

export interface DeviceProgram extends Schema.Schema.Type<typeof DeviceProgram> {}
export const DeviceProgram = Schema.Struct({
  os: Device.Os,
  arch: Device.Arch,
  version: Version,
  sha256: Sha256,
  sizeBytes: Schema.Int,
}).annotate({
  identifier: "Bundle.DeviceProgram",
  description: "The executor as one file that a person’s computer runs.",
})

export interface Manifest extends Schema.Schema.Type<typeof Manifest> {}
export const Manifest = Schema.Struct({
  parts: Schema.Array(Info),
  devicePrograms: Schema.optionalKey(Schema.Array(Schema.Json)).annotate({
    description:
      "Bundle.DeviceProgram, one for each kind of computer. Read each one alone: a newer Ren can know more kinds.",
  }),
  bundles: Schema.optionalKey(Schema.Json).annotate({
    description:
      "The last manifest in the old form, unchanged. Only a server from before `parts` reads it, after a revert.",
  }),
}).annotate({
  identifier: "Bundle.Manifest",
  description: "The version of each part that machines run now. The deploy writes it last.",
})

export interface Download extends Schema.Schema.Type<typeof Download> {}
export const Download = Schema.Struct({
  ...Info.fields,
  url: Schema.String.annotate({ description: "A link that downloads the archive for a short time." }),
  tree: Schema.String.annotate({ description: "The folder that the machine unpacks it into." }),
}).annotate({ identifier: "Bundle.Download" })

// oxlint-disable-next-line ren/no-comments -- How Ren gives a machine its downloads: REN_BUNDLES at its start, and an update's payload.
export const Downloads = Schema.fromJsonString(Schema.Array(Download))

export const Versions = Schema.Record(Schema.String, Schema.String).annotate({
  identifier: "Bundle.Versions",
  description: "The version of each part that a machine runs, by Kind. A part that is missing is not on the machine.",
})
export type Versions = typeof Versions.Type

export const needs: Readonly<Record<"brain" | "hand", ReadonlyArray<Kind>>> = {
  brain: ["starter", "dependencies", "claude", "brain", "executor"],
  hand: ["starter", "dependencies", "executor"],
}

export const restarts: Readonly<Record<Kind, ReadonlyArray<"brain" | "executor">>> = {
  starter: ["brain", "executor"],
  dependencies: ["brain", "executor"],
  claude: ["brain"],
  brain: ["brain"],
  executor: ["executor"],
}

// oxlint-disable-next-line ren/no-comments -- Where the deploy stores an archive, under the bucket's bundles/ folder.
export const keyOf = (info: Pick<Info, "kind" | "version">) => `${info.kind}/${info.version}.tar.gz`

export const deviceKeyOf = (program: Pick<DeviceProgram, "os" | "arch" | "version">) =>
  `device/${program.os}-${program.arch}/${program.version}`

export const manifestKey = "current.json"

// oxlint-disable-next-line ren/no-comments -- A source bundle unpacks onto a copy of the dependencies, so its folder names both: a new dependencies bundle gives each source bundle a new folder.
export const treeOf = (bundles: ReadonlyArray<Pick<Info, "kind" | "version">>, kind: Kind) => {
  const versions = versionsOf(bundles)
  return kind === "brain" || kind === "executor" ? `${versions[kind]}-${versions.dependencies}` : versions[kind]
}

// oxlint-disable-next-line ren/no-comments -- The version of each kind, as a machine's row keeps them; empty for a kind that is missing.
export const versionsOf = (bundles: ReadonlyArray<Pick<Info, "kind" | "version">>) => {
  const version = (kind: Kind) => bundles.find((bundle) => bundle.kind === kind)?.version ?? ""
  return {
    starter: version("starter"),
    dependencies: version("dependencies"),
    claude: version("claude"),
    brain: version("brain"),
    executor: version("executor"),
  }
}

export const executorVersion = (tree: string, starter: string) => (starter ? `${tree}-${starter}` : tree)

export const brainVersion = (tree: string, starter: string, claude: string, executor: string) => {
  if (!starter || !claude) return tree
  const version = `${tree}-${starter}-${claude}`
  return executor ? `${version}-${executor}` : version
}
