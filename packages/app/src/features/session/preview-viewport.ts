export * as PreviewViewport from "./preview-viewport.js"

export interface Info {
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly zoom?: number | undefined
}

export const responsive: Info = {}

export const presets = [
  { id: "responsive", label: "Responsive", width: undefined },
  { id: "desktop", label: "Desktop", width: 1440 },
  { id: "tablet", label: "Tablet", width: 768 },
  { id: "mobile", label: "Mobile", width: 390 },
] as const

export const limits = { min: 100, max: 4000 } as const

const zooms = { min: 0.1, max: 2, step: 0.1 } as const

export const presetOf = (viewport: Info) =>
  viewport.height === undefined ? presets.find((each) => each.width === viewport.width)?.id : undefined

const sizeOf = (typed: string) => {
  const size = Number(typed.trim())
  return Number.isInteger(size) && size >= limits.min && size <= limits.max ? size : undefined
}

export const custom = (width: string, height: string): Info | undefined => {
  const size = { width: sizeOf(width), height: height.trim() === "" ? undefined : sizeOf(height) }
  return size.width === undefined || (height.trim() !== "" && size.height === undefined) ? undefined : size
}

export const percent = (scale: number) => `${Math.round(scale * 100)}%`

export const sizeText = (viewport: Info) =>
  viewport.height ? `${viewport.width} × ${viewport.height} px` : `${viewport.width} px`

export const stepped = (scale: number, step: 1 | -1) =>
  Math.min(zooms.max, Math.max(zooms.min, Math.round((scale + step * zooms.step) * 10) / 10))

export const layout = (viewport: Info, space: { readonly width: number; readonly height: number }) => {
  const fit = Math.min(
    1,
    viewport.width ? space.width / viewport.width : 1,
    viewport.height ? space.height / viewport.height : 1,
  )
  const scale = viewport.zoom ?? fit
  return {
    scale,
    width: viewport.width ?? space.width / scale,
    height: viewport.height ?? space.height / scale,
  }
}

export const pathIn = (address: string, typed: string) => {
  const text = typed.trim().replace(/^https?:\/\//iu, "")
  const path = text.startsWith(address) ? text.slice(address.length) : text
  if (path === "") return "/"
  return path.startsWith("/") && !/^\/[/\\]/u.test(path) ? path : undefined
}
