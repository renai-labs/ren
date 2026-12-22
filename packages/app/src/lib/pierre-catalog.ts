// oxlint-disable-next-line ren/no-comments -- File views and workers use Pierre Highlights' built-in lexers. Keep the optional TextMate catalog to Ren's two palettes and no additional grammars.
export const bundledLanguages = {}

const palettes = new Map([
  ["pierre-light", { load: () => import("@pierre/theme/pierre-light") }],
  ["pierre-dark", { load: () => import("@pierre/theme/pierre-dark") }],
])

export const themes = { getTheme: (name: string) => palettes.get(name) }
