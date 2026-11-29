import { IconLayoutKanbanFilled, IconLayoutListFilled } from "@tabler/icons-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const labels = ["Icons", "Emoji", "Upload", "Recent", "Shared", "Archived", "Drafts", "Templates"]

export default story({
  title: "Tabs",
  section: "Primitives",
  description:
    "A segmented switch between views: Form and Spec in the custom app dialog, List and Board in the task display popover, Icons and Emoji in the icon picker, the workspace panel's file tabs. Labels are the app's own, except file tabs (file names).",
  source: ["packages/ui/src/components/tabs.tsx"],
  dropped:
    "Data and Account (no data). Page tabs (PageTabs, separate 28px pills) have their own story. tabsListVariants (the list recipe on another element) and a vertical orientation have no caller.",
  width: 480,
  controls: {
    variant: control.select(
      "Variant",
      [
        { value: "default", label: "Default (segmented)" },
        { value: "line", label: "Line (underline on the active tab)", note: "No caller uses the line variant today." },
      ],
      "default",
    ),
    width: control.select(
      "List width",
      [
        { value: "fit", label: "Fits its tabs" },
        { value: "full", label: "Full width (icon picker, task display)" },
      ],
      "fit",
    ),
    icons: control.boolean("Icons", false),
    active: control.state(
      [
        { value: "first", label: "First tab active" },
        { value: "second", label: "Second tab active" },
      ],
      "first",
      { label: "Active" },
    ),
    disabled: control.boolean("Second tab disabled", false),
    content: control.boolean("Panels (TabsContent)", false),
    count: control.quantity("Tabs", 2, [2, 3, 8]),
    first: control.text("First label", "Form"),
  },
  presets: [
    { label: "List and Board", values: { width: "full", icons: true, first: "List" } },
    { label: "Icon picker", values: { width: "full", first: "Icons", count: 3, content: true } },
    {
      label: "Eight tabs, narrow",
      values: { count: 8 },
      width: 320,
      note: "The list never wraps or scrolls by itself: extra tabs run past the container.",
    },
    { label: "Long label", values: { first: text.sentences }, width: 320 },
    { label: "Right-to-left", values: { first: shape.rtl } },
  ],
  render: (ctx) => {
    const tabs = Array.from({ length: Math.max(2, ctx.number("count")) }, (_unused, index) =>
      index === 0
        ? ctx.text("first")
        : index === 1
          ? ctx.on("icons")
            ? "Board"
            : "Spec"
          : labels[index % labels.length]!,
    )
    const value = ctx.is("active", "second") ? "tab-1" : "tab-0"
    return (
      <Tabs key={`${value}-${tabs.length}`} defaultValue={value}>
        <TabsList
          variant={ctx.get<"default" | "line">("variant")}
          className={ctx.is("width", "full") ? "w-full" : undefined}
        >
          {tabs.map((label, index) => (
            <TabsTrigger key={index} value={`tab-${index}`} disabled={ctx.on("disabled") && index === 1}>
              {ctx.on("icons") ? index % 2 === 0 ? <IconLayoutListFilled /> : <IconLayoutKanbanFilled /> : null}
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {ctx.on("content")
          ? tabs.map((label, index) => (
              <TabsContent key={index} value={`tab-${index}`} className="rounded-lg border p-4 text-muted-foreground">
                {label}: {text.typical}
              </TabsContent>
            ))
          : null}
      </Tabs>
    )
  },
})
