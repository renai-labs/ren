export * as VideoUrl from "./video-url.js"

export const is = (url: unknown): url is string =>
  typeof url === "string" && /^https?:\/\//iu.test(url) && /\.(?:mp4|webm|mov)$/iu.test(url.split(/[?#]/u)[0] ?? "")

const className = "my-2 block aspect-video w-full max-w-xl rounded-lg border bg-black"

export const player = { controls: true, preload: "metadata", playsInline: true, className } as const

export function preview(href: string, label: string) {
  const video = Object.assign(document.createElement("video"), player, { src: href, contentEditable: "false" })
  video.setAttribute("aria-label", label)
  return video
}
