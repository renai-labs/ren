export interface VsPage {
  slug: string
  name: string
  logo: string
  logoTone: "mono" | "color"
  hero: {
    before: string
    after?: string
    lead: string
    embed: { src: string; query: string; label: string; focusX: number; pausable?: boolean }
  }
  stack: { first: string; second: string; lead: string }
  onlyInRen: readonly { title: string; body: string; tile: string }[]
  compare: { first: string; second: string }
  compareGroups: readonly { name: string; rows: readonly { label: string; ren: boolean; them: boolean }[] }[]
  migrate: {
    first: string
    second: string
    prompt: string
    steps: readonly { title: string; detail: string }[]
    visuals: string
  }
}
