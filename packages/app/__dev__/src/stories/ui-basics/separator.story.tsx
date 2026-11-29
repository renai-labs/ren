import { IconBold, IconItalic, IconLink } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Separator } from "@ren/ui/separator"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Separator",
  section: "Primitives",
  description:
    "A hairline between groups: between a menu's sections (model picker, due date picker), in the composer's attach menu, between toolbar buttons and in page skeletons.",
  source: ["packages/ui/src/components/separator.tsx"],
  dropped: "Data, Account, Content and Quantity: it draws one line and nothing else.",
  width: 360,
  controls: {
    orientation: control.select(
      "Orientation",
      [
        { value: "horizontal", label: "Horizontal (between sections)" },
        { value: "vertical", label: "Vertical (between toolbar buttons)" },
      ],
      "horizontal",
    ),
  },
  render: (ctx) =>
    ctx.is("orientation", "vertical") ? (
      <div className="flex h-8 items-center gap-1">
        <Button variant="ghost" size="icon-sm" aria-label="Bold">
          <IconBold />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Italic">
          <IconItalic />
        </Button>
        <Separator orientation="vertical" className="mx-1 my-1.5" />
        <Button variant="ghost" size="icon-sm" aria-label="Link">
          <IconLink />
        </Button>
      </div>
    ) : (
      <div className="flex flex-col gap-1 text-sm">
        <span className="px-2 py-1">Claude Sonnet 4.5</span>
        <span className="px-2 py-1">GPT-5</span>
        <Separator className="my-0.5" />
        <span className="px-2 py-1 text-muted-foreground">Effort: High</span>
      </div>
    ),
})
