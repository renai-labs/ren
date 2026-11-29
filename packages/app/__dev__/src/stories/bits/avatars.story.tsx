import { AgentAvatar, ResourceAvatar, SpaceAvatar } from "../../../../src/components/resource-avatar.js"
import { PersonAvatar } from "../../../../src/components/person-avatar.js"
import { initials } from "../../../../src/lib/format.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const photo = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9b8a6"/><stop offset="1" stop-color="#7d6a5a"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><circle cx="32" cy="25" r="12" fill="#3b2f28"/><circle cx="32" cy="27" r="10" fill="#e8c4a6"/><path d="M10 64c2-14 11-21 22-21s20 7 22 21z" fill="#4e5d7a"/></svg>',
)}`

const broken = "http://localhost:5173/__dev__/missing-avatar.png"

const faces = {
  none: null,
  photo,
  broken,
  tile: "tabler:IconRocket:violet",
  emoji: ":🚀",
} as const

const personFaces = [
  { value: "none", label: "No picture (initial)" },
  { value: "photo", label: "Uploaded picture" },
  { value: "broken", label: "Picture that fails to load (initial)" },
  { value: "tile", label: "Organization logo: glyph" },
  { value: "emoji", label: "Organization logo: emoji" },
] as const

const personSizes = [
  { value: "4", label: "16px (task activity)" },
  { value: "5", label: "20px (default: lists, pickers, tables)" },
  { value: "6", label: "24px (chat message)" },
  { value: "7", label: "28px (sidebar account)" },
  { value: "9", label: "36px (preferences)" },
] as const

export default story({
  title: "Person avatar",
  section: "Data display",
  description:
    "A member's picture, or the first letter of their name when there is none: task rows and activity, pickers, members tables, chat messages, the sidebar's account and organization buttons. The caller passes the name and picture from the members or session data.",
  source: ["packages/app/src/components/person-avatar.tsx"],
  dropped:
    "Data and Account: the caller passes name and picture. Quantity: one avatar (stacks are drawn by their callers).",
  controls: {
    size: control.select("Size", personSizes, "5"),
    face: control.select("Picture", personFaces, "none"),
    initials: control.select(
      "Letters",
      [
        { value: "first", label: "First letter (default)" },
        { value: "two", label: "Two initials (sidebar account, spaces table)" },
      ],
      "first",
    ),
    name: control.text("Name", people[0].name),
  },
  presets: [
    { label: "36px, two initials", values: { size: "9", initials: "two" } },
    { label: "Emoji name", values: { name: shape.emoji, initials: "two" } },
    { label: "Right-to-left name", values: { name: shape.rtl } },
    { label: "CJK name", values: { name: people[6].name, size: "6" } },
    { label: "Lower-case and diacritics", values: { name: shape.diacritics, initials: "two" } },
    { label: "Empty name", values: { name: text.empty }, note: "A blank circle: nothing tells who it is." },
  ],
  render: (ctx) => {
    const name = ctx.text("name")
    const size = Number(ctx.get("size")) as 4 | 5 | 6 | 7 | 9
    return (
      <PersonAvatar
        name={name}
        image={faces[ctx.get<keyof typeof faces>("face")]}
        initials={ctx.is("initials", "two") ? initials(name) : undefined}
        size={size}
        title={name}
      />
    )
  },
})

const resourceFaces = [
  { value: "none", label: "No icon (default glyph)" },
  { value: "tile:neutral", label: "Glyph, neutral" },
  { value: "tile:azure", label: "Glyph, azure" },
  { value: "tile:violet", label: "Glyph, violet" },
  { value: "tile:green", label: "Glyph, green" },
  { value: "tile:amber", label: "Glyph, amber" },
  { value: "tile:coral", label: "Glyph, coral" },
  {
    value: "unknown",
    label: "Glyph the picker does not offer (IconHammer)",
    note: "Seeded spaces and agents use glyphs outside the picker's list (IconHammer, IconMap2, IconInbox…): the icon is dropped and the default cube or agent glyph shows instead.",
  },
  { value: "emoji", label: "Emoji" },
  { value: "photo", label: "Uploaded image" },
  { value: "broken", label: "Image that fails to load" },
] as const

const placements = {
  sidebarList: "size-4 rounded-sm",
  sidebarHeader: "size-5 rounded-md",
  agentList: "size-6 rounded-md",
  inbox: undefined,
  spacesTable: "size-8 rounded-lg",
  detail: "size-9 rounded-lg",
} as const

const iconOf = (face: string) =>
  face === "none"
    ? null
    : face === "unknown"
      ? "tabler:IconHammer:amber"
      : face === "emoji"
        ? ":🛰️"
        : face === "photo"
          ? photo
          : face === "broken"
            ? broken
            : `tabler:${face === "tile:neutral" ? "IconHome" : "IconCode"}:${face.slice(5)}`

export const Resource = story({
  title: "Space, agent and resource avatar",
  section: "Data display",
  description:
    "The picture of a space, an agent or an organization (ResourceAvatar, SpaceAvatar, AgentAvatar): an uploaded image, an emoji, a coloured glyph, or the default cube, lock or agent glyph. Sidebar, space header, spaces table, agents list, agent page and inbox; the icon comes from the resource's `icon` field.",
  source: ["packages/app/src/components/resource-avatar.tsx"],
  dropped:
    "Data and Account: the caller passes the icon. Content: a resource avatar shows no text of its own except the fallback the caller passes (ResourceAvatar's fallback is tried with a letter here).",
  controls: {
    kind: control.select(
      "Component",
      [
        { value: "space", label: "SpaceAvatar" },
        { value: "agent", label: "AgentAvatar" },
        { value: "resource", label: "ResourceAvatar (letter fallback, inbox author)" },
      ],
      "space",
    ),
    face: control.select("Icon", resourceFaces, "none"),
    spaceKind: control.select(
      "Space kind",
      [
        { value: "shared", label: "Shared (cube)" },
        { value: "private", label: "Private (lock)" },
      ],
      "shared",
      { when: { kind: ["space"] } },
    ),
    inline: control.boolean("Inline (bare glyph when there is no icon: sidebar, space label)", false, {
      when: { kind: ["space"] },
    }),
    placement: control.select(
      "Placement",
      [
        { value: "sidebarList", label: "16px (sidebar list, space label)" },
        { value: "sidebarHeader", label: "20px (sidebar header)" },
        { value: "agentList", label: "24px (agents list)" },
        { value: "inbox", label: "32px circle (inbox)" },
        { value: "spacesTable", label: "32px (spaces table)" },
        { value: "detail", label: "36px (agent page, space settings)" },
      ],
      "spacesTable",
    ),
    letter: control.text("Fallback letter", "P", { when: { kind: ["resource"] } }),
  },
  presets: [
    { label: "Private space in the sidebar", values: { spaceKind: "private", inline: true, placement: "sidebarList" } },
    { label: "Agent with a glyph, agent page", values: { kind: "agent", face: "tile:green", placement: "detail" } },
    { label: "Emoji, 16px", values: { face: "emoji", placement: "sidebarList" } },
    { label: "Inbox author, no picture", values: { kind: "resource", placement: "inbox" } },
  ],
  render: (ctx) => {
    const icon = iconOf(ctx.get("face"))
    const className = placements[ctx.get<keyof typeof placements>("placement")]
    if (ctx.is("kind", "agent")) return <AgentAvatar icon={icon} className={className} />
    if (ctx.is("kind", "resource"))
      return <ResourceAvatar icon={icon} fallback={ctx.text("letter")} className={className} />
    return (
      <SpaceAvatar
        space={{ kind: ctx.get("spaceKind"), icon }}
        inline={ctx.on("inline")}
        className={className}
      />
    )
  },
})
