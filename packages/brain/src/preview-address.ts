export * as PreviewAddress from "./preview-address.js"

import { Brain } from "@ren/schema/brain"
import { Identifier } from "@ren/schema/identifier"
import { Preview } from "@ren/schema/preview"
import { Option } from "effect"

export interface Target {
  readonly preview: Preview.ID
  readonly brain: Brain.ID
}

// oxlint-disable-next-line ren/no-comments -- The origin that the browser sees. Behind a proxy that ends TLS, the request itself says http.
export interface Found extends Target {
  readonly origin: string
}

const wildcard = "*"

const label = /^([0-9a-hjkmnp-tv-z]{26})-([0-9a-hjkmnp-tv-z]{26})$/u

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"])

const localSuffix = ".localhost"

const labelOf = (target: Target) =>
  `${Identifier.suffix(target.preview)}-${Identifier.suffix(target.brain)}`.toLowerCase()

const partsOf = (pattern: string) => {
  const [before, after] = new URL(pattern.replace(wildcard, "wildcard")).host.split("wildcard")
  return { before: before ?? "", after: after ?? "" }
}

// oxlint-disable-next-line ren/no-comments -- Each app gets an origin of its own, so it shares no cookies, storage or scripts with Ren or with another app. None: this deployment has no domain for that.
export const originOf = (pattern: string | undefined, brainUrl: URL, target: Target): Option.Option<string> => {
  const name = labelOf(target)
  if (!label.test(name)) return Option.none()
  if (pattern) return Option.some(new URL(pattern.replace(wildcard, name)).origin)
  return loopback.has(brainUrl.hostname)
    ? Option.some(`${brainUrl.protocol}//${name}${localSuffix}${brainUrl.port && `:${brainUrl.port}`}`)
    : Option.none()
}

export const targetOf = (pattern: string | undefined, url: URL): Option.Option<Found> => {
  const { before, after } = pattern ? partsOf(pattern) : { before: "", after: localSuffix }
  const host = pattern ? url.host : url.hostname
  if (!host.startsWith(before) || !host.endsWith(after)) return Option.none()
  const [, preview, brain] = label.exec(host.slice(before.length, host.length - after.length)) ?? []
  return preview && brain
    ? Option.some({
        preview: Preview.ID.make(`prv_${preview.toUpperCase()}`),
        brain: Brain.ID.make(`brn_${brain.toUpperCase()}`),
        origin: pattern ? new URL(pattern.replace(wildcard, `${preview}-${brain}`)).origin : url.origin,
      })
    : Option.none()
}
