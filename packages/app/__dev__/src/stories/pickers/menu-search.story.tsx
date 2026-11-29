import { Search } from "@ren/schema/search"
import { Button } from "@ren/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@ren/ui/dropdown-menu"
import { useState } from "react"
import { MenuSearch } from "../../../../src/components/menu-search.js"
import { people } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

function Menu(props: { query: string; placeholder: string; separator: boolean; count: number }) {
  const [query, setQuery] = useState(props.query)
  const names = Array.from({ length: props.count }, (_unused, index) => {
    const name = people[index % people.length]!.name
    return index < people.length ? name : `${name} ${index + 1}`
  })
  const shown = names.filter((name) => Search.matches(query, name))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>People</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-72">
        <MenuSearch value={query} onChange={setQuery} placeholder={props.placeholder} separator={props.separator} />
        {shown.map((name) => (
          <DropdownMenuItem key={name}>{name}</DropdownMenuItem>
        ))}
        {shown.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">Nothing matches</p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default story({
  title: "Menu search",
  section: "Pickers",
  description:
    "The search field pinned to the top of a long dropdown menu (time zones, agents, filter options, drive artifacts). It stays visible while the menu scrolls; the caller filters its own items and draws its own empty line.",
  source: ["packages/app/src/components/menu-search.tsx"],
  dropped:
    "Data and Account (it holds no data). The items and the no-match line around it are the caller's; this story draws a plain list of people to show the field pinned over a scrolling menu.",
  controls: {
    separator: control.boolean("Separator under the field", true, {
      help: "Off in the agent picker, which draws its list in its own padded group.",
    }),
    state: control.state([
      { value: "open", label: "Menu open" },
      { value: "scrolled", label: "Menu open, scrolled down (field stays pinned)" },
      { value: "closed", label: "Closed" },
    ]),
    query: control.text("Typed search", ""),
    placeholder: control.text("Placeholder", "Search people…"),
    count: control.quantity("Items in the menu", 8, [0, 1, 8, 60]),
  },
  presets: [{ label: "Search that matches nothing", values: { query: "zzzz" } }],
  render: (ctx) => (
    <Menu
      key={`${ctx.text("query")}-${ctx.number("count")}`}
      query={ctx.text("query")}
      placeholder={ctx.text("placeholder")}
      separator={ctx.on("separator")}
      count={ctx.number("count")}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-slot=dropdown-menu-trigger]")
    const content = await play.find("[data-slot=dropdown-menu-content]")
    if (ctx.is("state", "scrolled")) {
      await play.wait(200)
      content.scrollTop = content.scrollHeight
    }
  },
})
