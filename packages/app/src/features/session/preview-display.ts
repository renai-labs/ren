export * as PreviewDisplay from "./preview-display.js"

import type { Preview } from "@ren/schema/preview"

const kinds: Readonly<Record<Preview.Kind, string>> = { web: "Web", artifact: "Artifact" }

export const place = (preview: Pick<Preview.Info, "kind" | "address">) =>
  preview.kind === "web" ? preview.address : "Development copy"

export const summary = (
  preview: Pick<Preview.Info, "kind" | "address"> & {
    readonly state?: Preview.State
    readonly detail?: string | null
  },
) => {
  const isSteady = preview.state === "live" || preview.state === "sleeping"
  return `${kinds[preview.kind]} · ${(!isSteady && preview.detail) || place(preview)}`
}
