import { IconCheck } from "@tabler/icons-react"
import { Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage } from "@ren/ui/avatar"
import { initials } from "../../../../src/lib/format.js"
import { people, shape } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const sizes = ["sm", "default", "lg"] as const
type Size = (typeof sizes)[number]

const portrait = (hue: number) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue} 45% 62%)"/><stop offset="1" stop-color="hsl(${hue} 50% 38%)"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="hsl(${hue} 30% 88%)"/><path d="M12 64c2-14 10-21 20-21s18 7 20 21z" fill="hsl(${hue} 30% 88%)"/></svg>`,
  )}`

const broken = "data:image/png;base64,broken"

const images = {
  none: () => undefined,
  loaded: (index: number) => portrait((index * 47) % 360),
  broken: () => broken,
} as const

export default story({
  title: "Avatar",
  section: "Primitives",
  description:
    "A person's or resource's round picture with initials or a glyph when there is no image: members, assignees, spaces, agents, the consent and invitation pages. The image and name come from the member or resource record.",
  source: ["packages/ui/src/components/avatar.tsx"],
  dropped:
    "Data and Account (the caller passes the image). An image still loading looks exactly like no image: the fallback shows until it decodes. Product wrappers (PersonAvatar, SpaceAvatar, AgentAvatar) have their own stories.",
  controls: {
    size: control.select("Size", sizes, "default"),
    image: control.select(
      "Image",
      [
        { value: "none", label: "None: initials" },
        { value: "loaded", label: "Loaded" },
        { value: "broken", label: "Failed to load: initials" },
      ],
      "none",
    ),
    badge: control.select(
      "Badge",
      [
        { value: "none", label: "None" },
        { value: "dot", label: "Dot (AvatarBadge)" },
        { value: "icon", label: "With icon", note: "The small size hides the badge's icon on purpose." },
      ],
      "none",
    ),
    name: control.text("Name", people[0].name, { help: "The fallback shows its first two initials." }),
  },
  presets: [
    { label: "One-letter name", values: { name: people[7].name } },
    {
      label: "Emoji name",
      values: { name: shape.emojiOnly },
      note: "initials() in lib/format.ts takes the first UTF-16 unit, so an emoji name shows a broken glyph (�).",
    },
    { label: "CJK name", values: { name: people[6].name, size: "lg" } },
  ],
  render: (ctx) => {
    const image = images[ctx.get<keyof typeof images>("image")](1)
    return (
      <Avatar size={ctx.get<Size>("size")} title={ctx.text("name")}>
        {image ? <AvatarImage src={image} alt="" /> : null}
        <AvatarFallback>{initials(ctx.text("name"))}</AvatarFallback>
        {ctx.is("badge", "dot") ? <AvatarBadge /> : null}
        {ctx.is("badge", "icon") ? (
          <AvatarBadge>
            <IconCheck />
          </AvatarBadge>
        ) : null}
      </Avatar>
    )
  },
})

export const Group = story({
  title: "Avatar group",
  section: "Primitives",
  description:
    "Overlapping avatars with a count of the rest, as in the spaces table's members column. The people come from the space's members.",
  source: ["packages/ui/src/components/avatar.tsx"],
  dropped: "Data and Account (the caller passes the people and decides how many to show).",
  controls: {
    size: control.select("Size", sizes, "sm"),
    image: control.select(
      "Images",
      [
        { value: "none", label: "None: initials" },
        { value: "loaded", label: "Loaded" },
        { value: "broken", label: "Failed to load: initials" },
      ],
      "none",
    ),
    count: control.quantity("People shown", 4, [0, 1, 4, 12, 60]),
    rest: control.quantity("More (AvatarGroupCount)", 3, [0, 3, 99, 1204], {
      help: "People not shown. 0 hides the count.",
    }),
  },
  presets: [
    {
      label: "Four-digit rest",
      values: { rest: 1204 },
      note: "The count is a fixed circle: “+1204” is wider than it and runs past both sides.",
    },
    {
      label: "Sixty people",
      values: { count: 60 },
      width: 320,
      note: "The group never wraps or clips: it runs past its container.",
    },
  ],
  render: (ctx) => {
    const size = ctx.get<Size>("size")
    const image = images[ctx.get<keyof typeof images>("image")]
    return (
      <AvatarGroup>
        {Array.from({ length: ctx.number("count") }, (_unused, index) => {
          const person = people[index % people.length]!
          const src = image(index)
          return (
            <Avatar key={index} size={size} title={person.name}>
              {src ? <AvatarImage src={src} alt="" /> : null}
              <AvatarFallback>{initials(person.name)}</AvatarFallback>
            </Avatar>
          )
        })}
        {ctx.number("rest") > 0 ? <AvatarGroupCount>+{ctx.number("rest")}</AvatarGroupCount> : null}
      </AvatarGroup>
    )
  },
})
