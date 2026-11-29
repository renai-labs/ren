import { Avatar } from "@ren/ui/avatar"
import { AppAvatarFallback, AppAvatarImage, AppIcon } from "../../../../src/components/app-icon.js"
import { DefaultIcon } from "../../../../src/components/default-icon.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const icons = {
  none: null,
  logo: "https://cdn.useren.ai/mcp-icons/linear.png",
  small: "https://cdn.useren.ai/mcp-icons/sentry.ico",
  wide: "https://www.cypress.io/images/logo.svg",
  glyph: "https://cdn.jsdelivr.net/npm/heroicons@2.2.0/20/solid/microphone.svg",
  broken: "http://localhost:5173/__dev__/missing-app-icon.png",
} as const

const iconOptions = [
  { value: "logo", label: "Square logo (Linear)" },
  { value: "none", label: "No icon: a glyph picked from the name and description" },
  { value: "small", label: "Small favicon (.ico): on a white tile" },
  {
    value: "wide",
    label: "Transparent SVG logo (Cypress)",
    note: "A dark mark on a transparent background nearly vanishes on the dark surface: only images under 64px or not square get the white tile.",
  },
  { value: "glyph", label: "Icon-set glyph (heroicons URL): white on a colour tile" },
  { value: "broken", label: "Image that fails to load: default glyph" },
] as const

const sizes = [
  { value: "sm", label: "20px (sm)" },
  { value: "md", label: "32px (md, default)" },
  { value: "lg", label: "40px (lg: app sheet)" },
  { value: "xl", label: "44px (xl: app page)" },
] as const

const topics = [
  { value: "Linear", label: "Linear (tasks)" },
  { value: "Gmail", label: "Gmail (mail)" },
  { value: "Postgres", label: "Postgres (database)" },
  { value: "Stripe", label: "Stripe (payments)" },
  { value: "Weather forecast", label: "Weather" },
  { value: "Zylo", label: "No topic: kind glyph, colour from the name" },
] as const

export default story({
  title: "App icon",
  section: "Apps",
  description:
    "An app's picture in the catalog, the app sheet and page, and the settings lists (AppIcon). The icon URL and the name come from the app registry; a missing, failing or icon-set image falls back to a glyph on a colour tile chosen from the name and description.",
  source: ["packages/app/src/components/app-icon.tsx"],
  dropped:
    "Data and Account: the caller passes the app. Quantity: one icon. Content beyond the name: the icon shows no text.",
  controls: {
    icon: control.select("Icon", iconOptions, "logo"),
    size: control.select("Size", sizes, "md"),
    name: control.select("Name", topics, "Linear", { group: "Content" }),
    description: control.text("Description", "Issue tracking and project planning", {
      help: "Only read when there is no image: its words can pick the glyph.",
    }),
  },
  presets: [
    { label: "Catalog row", values: { size: "lg" } },
    { label: "No icon, unmatched name", values: { icon: "none", name: "Zylo", description: "" } },
    { label: "Favicon, app page", values: { icon: "small", size: "xl" } },
    { label: "Transparent SVG, small", values: { icon: "wide", size: "sm" } },
  ],
  render: (ctx) => (
    <AppIcon
      name={ctx.get("name")}
      description={ctx.text("description") || null}
      icon={icons[ctx.get<keyof typeof icons>("icon")]}
      size={ctx.get<"sm" | "md" | "lg" | "xl">("size")}
    />
  ),
})

export const Composer = story({
  title: "App avatar (composer apps menu)",
  section: "Apps",
  description:
    "The 20px app picture in the composer's apps popover (AppAvatarImage over AppAvatarFallback inside an Avatar). The icon comes from the session's apps; while it loads, or when it fails or is an icon-set glyph, the fallback tile shows.",
  source: ["packages/app/src/components/app-icon.tsx"],
  dropped: "Data and Account: the caller passes the app. Quantity: the list is the composer's (Chat composer stories).",
  controls: {
    icon: control.select("Icon", iconOptions, "logo"),
    name: control.select("Name", topics, "Linear", { group: "Content" }),
  },
  render: (ctx) => (
    <Avatar size="sm" className="data-[size=sm]:size-5">
      <AppAvatarImage src={icons[ctx.get<keyof typeof icons>("icon")] ?? undefined} />
      <AppAvatarFallback name={ctx.get("name")} />
    </Avatar>
  ),
})

export const Default = story({
  title: "Default app, skill and MCP icon",
  section: "Apps",
  description:
    "The glyph on a colour tile that stands in for a missing icon (DefaultIcon): a topic glyph when the name or description names one (mail, tasks, database…), otherwise the kind's glyph with a colour from the name. App sheet's MCP and skill cards, usage lists.",
  source: ["packages/app/src/components/default-icon.tsx"],
  dropped: "Data and Account: the caller passes name and description. Quantity: one icon.",
  controls: {
    kind: control.select(
      "Kind",
      [
        { value: "app", label: "App" },
        { value: "skill", label: "Skill" },
        { value: "mcp", label: "MCP server" },
      ],
      "skill",
    ),
    tile: control.select(
      "Tile",
      [
        { value: "auto", label: "From the name (topic or hash)" },
        { value: "bg-chart-1", label: "App's tile: blue" },
        { value: "bg-chart-2", label: "App's tile: green" },
        { value: "bg-chart-3", label: "App's tile: amber" },
        { value: "bg-chart-4", label: "App's tile: red" },
      ],
      "auto",
      { help: "In the app sheet, cards take the app's own tile and the kind's glyph." },
    ),
    size: control.select(
      "Size",
      [
        { value: "default", label: "40px (app sheet cards)" },
        { value: "size-4 rounded-sm", label: "16px (usage lists)" },
      ],
      "default",
    ),
    name: control.text("Name", "review-pull-request"),
    description: control.text("Description", "Reviews a GitHub pull request and leaves comments", {
      help: "Its words can pick the glyph when the name does not.",
    }),
  },
  presets: [
    { label: "No topic in the text", values: { name: "zylo", description: "" } },
    { label: "MCP on the app's tile", values: { kind: "mcp", tile: "bg-chart-3", name: "stripe" } },
    { label: "Usage list", values: { size: "size-4 rounded-sm" } },
    { label: "Non-Latin name", values: { name: shape.cjk, description: "" } },
    { label: "Long name", values: { name: text.unbreakable } },
  ],
  render: (ctx) => (
    <DefaultIcon
      kind={ctx.get<"app" | "skill" | "mcp">("kind")}
      name={ctx.text("name")}
      description={ctx.text("description") || null}
      tile={ctx.is("tile", "auto") ? undefined : ctx.get("tile")}
      className={ctx.is("size", "default") ? undefined : ctx.get("size")}
    />
  ),
})
