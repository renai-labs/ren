import { IconFileText, IconListCheck } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@ren/ui/empty"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Empty",
  section: "Data display",
  description:
    "The message in place of a list or preview with nothing to show: “No tasks yet”, “No preview”, “No file at …”, an empty search. The app's EmptyState wraps it; titles can carry data, such as a file path.",
  source: ["packages/ui/src/components/empty.tsx"],
  dropped: "Data and Account (the caller decides when the list is empty and what to offer). Quantity (one message).",
  width: 560,
  controls: {
    media: control.select(
      "Media (EmptyMedia)",
      [
        { value: "none", label: "None" },
        { value: "default", label: "Glyph (file icon)" },
        { value: "icon", label: "Icon tile" },
      ],
      "none",
    ),
    header: control.boolean("Title (EmptyHeader + EmptyTitle)", true),
    action: control.boolean("Action (EmptyContent)", true),
    title: control.text("Title", "No tasks yet", { when: { header: [true] } }),
    description: control.text("Description", "Tasks you create or that agents open show up here.", { multiline: true }),
  },
  presets: [
    { label: "Description only", values: { header: false, action: false, description: "No chats match “deploy”." } },
    {
      label: "No preview",
      values: {
        media: "default",
        title: "No preview",
        description: "This file is not text (application/zip).",
        action: false,
      },
    },
    {
      label: "Missing file, long path",
      values: {
        media: "default",
        title: `No file at ${text.url}`,
        description: "It may have been moved or deleted.",
        action: false,
      },
      width: 320,
    },
    { label: "Unbreakable", values: { title: text.unbreakable, description: text.identifier }, width: 320 },
    { label: "Long description", values: { description: text.paragraph } },
    { label: "Right-to-left", values: { title: shape.rtl, description: shape.mixed } },
  ],
  render: (ctx) => (
    <Empty>
      {ctx.on("header") ? (
        <EmptyHeader>
          {ctx.is("media", "none") ? null : (
            <EmptyMedia
              variant={ctx.is("media", "icon") ? "icon" : "default"}
              className={ctx.is("media", "default") ? "[&_svg]:size-6" : undefined}
            >
              {ctx.is("media", "icon") ? <IconListCheck /> : <IconFileText />}
            </EmptyMedia>
          )}
          <EmptyTitle>{ctx.text("title")}</EmptyTitle>
          <EmptyDescription>{ctx.text("description")}</EmptyDescription>
        </EmptyHeader>
      ) : (
        <EmptyDescription>{ctx.text("description")}</EmptyDescription>
      )}
      {ctx.on("action") ? (
        <EmptyContent>
          <Button size="sm">New task</Button>
        </EmptyContent>
      ) : null}
    </Empty>
  ),
})
