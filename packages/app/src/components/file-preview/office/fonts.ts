import {
  resolveBundledFamilyFace,
  resolveLastResortFace,
  resolveMetricCompatFace,
  resolveScriptFallbackFace,
  type BundledFontFace,
} from "@betteroffice/fonts"
import type { FontRequest } from "./slide-text.js"

const shippedFace = (face: BundledFontFace | undefined) => (face?.script?.startsWith("cjk-") ? undefined : face)

export function presentationFace({ want, style: { bold, italic } }: FontRequest) {
  if ("script" in want) return resolveScriptFallbackFace(want.script, bold, italic)
  const family = want.family
  const base = family
    .trim()
    .split(/[\s-]+/)
    .slice(0, -1)
    .join(" ")
  return (
    shippedFace(resolveMetricCompatFace(family, bold, italic)) ??
    shippedFace(resolveBundledFamilyFace(family, bold, italic)) ??
    shippedFace(resolveLastResortFace(family, bold, italic, "powerpoint")) ??
    shippedFace(resolveLastResortFace(base, bold, italic, "powerpoint")) ??
    resolveLastResortFace("", bold, italic, "powerpoint")
  )
}
