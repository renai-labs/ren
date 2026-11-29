import { LoadMore } from "../../../../src/components/load-more.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Load more (infinite list end)",
  section: "Data display",
  description:
    "The end of a paged list (LoadMore) in the app catalog and the Add app dialog: an invisible line that asks for the next page when it scrolls near, and a spinner while that page loads.",
  source: ["packages/app/src/components/load-more.tsx"],
  dropped: "Content and Quantity: it draws no text and one item. Account: none.",
  width: 480,
  controls: {
    state: control.state([
      { value: "loading", label: "Loading the next page (spinner)" },
      { value: "more", label: "More pages: invisible sentinel" },
      { value: "end", label: "Last page: nothing" },
    ]),
  },
  render: (ctx) => (
    <div className="flex min-h-8 flex-col justify-center rounded-md border border-dashed">
      <LoadMore more={!ctx.is("state", "end")} loading={ctx.is("state", "loading")} onMore={() => undefined} />
    </div>
  ),
})
