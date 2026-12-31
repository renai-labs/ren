export * as PreviewDisplay from "./preview-display.js"

import type { Preview } from "@ren/schema/preview"

type Named = Pick<Preview.Info, "kind" | "name" | "address">

const nouns: Readonly<Record<Preview.Kind, string>> = {
  web: "app",
  artifact: "app",
  android: "emulator",
  ios: "simulator",
}

export const noun = (kind: Preview.Kind) => nouns[kind]

export const isTablet = (preview: Named) => /ipad|tablet/iu.test(`${preview.name} ${preview.address}`)

export const kind = (preview: Named) => {
  switch (preview.kind) {
    case "web":
      return "Web"
    case "artifact":
      return "Artifact"
    case "android":
      return "Android emulator"
    case "ios":
      return isTablet(preview) ? "iPadOS simulator" : "iOS simulator"
  }
}

// oxlint-disable-next-line ren/no-comments -- What people call a device when they search for one. They mix up simulator and emulator, so each finds both.
export const words = (kind: Preview.Kind) => {
  const device = "phone mobile device simulator emulator"
  switch (kind) {
    case "web":
    case "artifact":
      return ""
    case "android":
      return device
    case "ios":
      return `${device} iphone ipad`
  }
}

export const place = (preview: Pick<Preview.Info, "kind" | "address">, computer: string | undefined) => {
  if (preview.kind === "artifact") return "Development copy"
  return (preview.kind !== "web" && computer) || preview.address
}

export const summary = (
  preview: Named & { readonly state?: Preview.State; readonly detail?: string | null },
  computer: string | undefined,
) => {
  const isSteady = preview.state === "live" || preview.state === "sleeping"
  return `${kind(preview)} · ${(!isSteady && preview.detail) || place(preview, computer)}`
}
