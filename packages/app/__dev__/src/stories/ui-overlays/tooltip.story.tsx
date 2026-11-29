import { IconSearch } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Kbd } from "@ren/ui/kbd"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@ren/ui/tooltip"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Tooltip",
  section: "Overlays",
  description:
    "The label on icon buttons, collapsed sidebar rows, truncated names and shortcuts: TooltipProvider (mounted once in App), Tooltip, TooltipTrigger and TooltipContent, with an optional key cap.",
  source: ["packages/ui/src/components/tooltip.tsx"],
  dropped:
    "Data and Account (no data). Hover is the panel's forced state; the Open option holds the tooltip open without it.",
  overlay: true,
  width: 720,
  height: 480,
  controls: {
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed: only the trigger" },
    ]),
    side: control.select("Side", ["top", "bottom", "left", "right"], "top"),
    align: control.select("Align", ["center", "start", "end"], "center"),
    shortcut: control.boolean("Key cap", true),
    label: control.text("Label", "Search"),
    keys: control.text("Keys", "⌘K", { help: "Shown in a Kbd after the label." }),
  },
  presets: [
    { label: "Plain label", values: { shortcut: false, label: "Copy link" } },
    {
      label: "Long label",
      values: { label: text.sentences },
      note: "Wraps at max-w-xs (320px); fine, but a sentence in a tooltip is long to read.",
    },
    { label: "Unbreakable", values: { label: text.unbreakable } },
    { label: "Right-to-left", values: { label: shape.rtl } },
  ],
  render: (ctx) => (
    <TooltipProvider delay={0}>
      <div style={{ display: "grid", placeItems: "center", height: 480 }}>
        <Tooltip defaultOpen={ctx.is("state", "open")}>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={ctx.text("label")} />}>
            <IconSearch />
          </TooltipTrigger>
          <TooltipContent
            side={ctx.get<"top" | "bottom" | "left" | "right">("side")}
            align={ctx.get<"center" | "start" | "end">("align")}
          >
            {ctx.text("label")}
            {ctx.on("shortcut") ? <Kbd>{ctx.text("keys")}</Kbd> : null}
          </TooltipContent>
        </Tooltip>
      </div>
    </TooltipProvider>
  ),
})
