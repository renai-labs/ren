import { IconApps, IconChevronRight, IconDots } from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { Button } from "@ren/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemHeader,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@ren/ui/item"
import { Switch } from "@ren/ui/switch"
import { Fragment } from "react"
import { useRecorded } from "../../kit/data.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

interface App {
  id: string
  name: string
  description: string
}

const tile = (name: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="hsl(${(name.length * 37) % 360} 45% 45%)"/><text x="20" y="26" font-family="sans-serif" font-size="16" font-weight="600" fill="white" text-anchor="middle">${name.charAt(0)}</text></svg>`,
  )}`

export default story({
  title: "Item",
  section: "Data display",
  description:
    "A row with media, a title, a description and actions: settings rows (Rows and Row on every settings page), app rows in the catalog, custom app tools. Names and descriptions come from the record the row shows; here, the recorded app registry.",
  source: ["packages/ui/src/components/item.tsx"],
  dropped:
    "Data and Account (the caller passes the record and decides which actions show). The settings Row and the app row wrappers have their own stories. Zero rows: an empty group draws nothing, and callers show an Empty instead.",
  width: 640,
  controls: {
    variant: control.select("Variant", ["default", "outline", "muted"], "default"),
    size: control.select("Size", ["default", "sm", "xs"], "default"),
    media: control.select(
      "Media (ItemMedia)",
      [
        { value: "none", label: "None" },
        { value: "icon", label: "Icon" },
        { value: "image", label: "Image" },
      ],
      "image",
    ),
    description: control.boolean("Description", true),
    actions: control.select(
      "Actions (ItemActions)",
      [
        { value: "none", label: "None" },
        { value: "button", label: "Button and menu" },
        { value: "switch", label: "Switch" },
        { value: "chevron", label: "Chevron (row is a link)" },
      ],
      "button",
    ),
    badge: control.boolean("Badge in the title", false),
    header: control.boolean("Header (ItemHeader)", false),
    footer: control.boolean("Footer (ItemFooter)", false),
    link: control.boolean("Row is a link (render a)", false),
    separators: control.boolean("Separators (ItemSeparator)", true),
    count: control.quantity("Rows", 3, [1, 3, 12, 60]),
    title: control.text("First title", "", { help: "Empty: the recorded app's name." }),
    caption: control.text("First description", "", { help: "Empty: the recorded app's description." }),
  },
  presets: [
    { label: "Settings rows", values: { variant: "default", media: "none", actions: "switch", count: 4 } },
    {
      label: "Tools list",
      values: { variant: "outline", size: "xs", media: "icon", actions: "none", separators: false },
    },
    { label: "Long text", values: { title: text.sentences, caption: text.paragraph, badge: true }, width: 400 },
    {
      label: "Unbreakable",
      values: { title: text.unbreakable, caption: text.url },
      width: 400,
      note: "An unbroken word cannot shrink: the row wraps media, text and actions onto separate lines and the title still runs past the edge. ItemTitle's line-clamp-1 does nothing because its flex display wins.",
    },
    { label: "Right-to-left", values: { title: shape.rtl, caption: shape.mixed } },
  ],
  render: (ctx) => {
    const apps = useRecorded<{ items: App[] }>("GET /app-registry?page=1&pageSize=100").items
    const rows = Array.from({ length: ctx.number("count") }, (_unused, index) => {
      const app = apps[index % apps.length]!
      return {
        id: `${app.id}-${index}`,
        name: index === 0 && ctx.text("title") ? ctx.text("title") : app.name,
        description: index === 0 && ctx.text("caption") ? ctx.text("caption") : app.description,
      }
    })
    const size = ctx.get<"default" | "sm" | "xs">("size")
    const variant = ctx.get<"default" | "outline" | "muted">("variant")
    return (
      <ItemGroup>
        {rows.map((row, index) => (
          <Fragment key={row.id}>
            {index > 0 && ctx.on("separators") ? <ItemSeparator /> : null}
            <Item
              variant={variant}
              size={size}
              role="listitem"
              {...(ctx.on("link") ? { render: <a href="#item" onClick={(event) => event.preventDefault()} /> } : {})}
            >
              {ctx.on("header") ? (
                <ItemHeader>
                  <span className="text-xs text-muted-foreground">Engineering</span>
                  <span className="text-xs text-muted-foreground">Added Nov 26</span>
                </ItemHeader>
              ) : null}
              {ctx.is("media", "icon") ? (
                <ItemMedia variant="icon">
                  <IconApps />
                </ItemMedia>
              ) : null}
              {ctx.is("media", "image") ? (
                <ItemMedia variant="image">
                  <img src={tile(row.name)} alt="" />
                </ItemMedia>
              ) : null}
              <ItemContent>
                <ItemTitle>
                  {row.name}
                  {ctx.on("badge") ? <Badge variant="secondary">Connected</Badge> : null}
                </ItemTitle>
                {ctx.on("description") ? <ItemDescription>{row.description}</ItemDescription> : null}
              </ItemContent>
              {ctx.is("actions", "button") ? (
                <ItemActions>
                  <Button variant="secondary" size="sm">
                    Connect
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label="More">
                    <IconDots />
                  </Button>
                </ItemActions>
              ) : null}
              {ctx.is("actions", "switch") ? (
                <ItemActions>
                  <Switch aria-label={`Use ${row.name}`} defaultChecked={index % 2 === 0} />
                </ItemActions>
              ) : null}
              {ctx.is("actions", "chevron") ? (
                <ItemActions>
                  <IconChevronRight className="size-4 text-muted-foreground" />
                </ItemActions>
              ) : null}
              {ctx.on("footer") ? (
                <ItemFooter>
                  <span className="text-xs text-muted-foreground">12 tools</span>
                  <span className="text-xs text-muted-foreground">Used by 3 spaces</span>
                </ItemFooter>
              ) : null}
            </Item>
          </Fragment>
        ))}
      </ItemGroup>
    )
  },
})
