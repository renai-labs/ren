import { useState } from "react"
import { ToolbarSearch } from "../../../../src/components/toolbar-search.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

function Search(props: { label: string; value: string }) {
  const [value, setValue] = useState(props.value)
  return <ToolbarSearch label={props.label} value={value} onChange={setValue} />
}

export default story({
  title: "Toolbar search",
  section: "Forms",
  description:
    "The search field in page toolbars (ToolbarSearch): Tasks, Drive, Apps, Members, Memory. It filters the page as you type; a clear button appears once there is text, and Escape clears it.",
  source: ["packages/app/src/components/toolbar-search.tsx"],
  dropped: "Data and Account: the page owns the query and the filtering.",
  controls: {
    placeholder: control.text("Placeholder", "Search tasks"),
    value: control.text("Typed text", "", {
      help: "Empty: the placeholder shows; anything else shows the clear button.",
    }),
    state: control.state([
      { value: "idle", label: "Idle" },
      { value: "focused", label: "Focused" },
    ]),
  },
  presets: [
    { label: "Typed", values: { value: "webhook" } },
    {
      label: "Long text",
      values: { value: text.sentences },
      note: "The field keeps its width; the text scrolls inside it.",
    },
    {
      label: "Long placeholder",
      values: { placeholder: text.typical },
      note: "The placeholder is cut at the field's edge.",
    },
    { label: "Right-to-left", values: { value: shape.rtl } },
  ],
  render: (ctx) => <Search label={ctx.text("placeholder")} value={ctx.text("value")} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "focused")) await play.focus("[data-toolbar-search] input")
  },
})
