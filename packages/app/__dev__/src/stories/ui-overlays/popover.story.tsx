import { Button } from "@ren/ui/button"
import { Field, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@ren/ui/popover"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const widths = { "w-72": "w-72", "w-80": "w-80", "w-96": "w-96", "w-auto": "w-auto" } as const

export default story({
  title: "Popover",
  section: "Overlays",
  description:
    "The floating panel under pickers, the due-date calendar, the icon picker, a chat's context usage and the composer's startup error: Popover, PopoverTrigger, PopoverContent, PopoverHeader, PopoverTitle and PopoverDescription. Callers set the width and padding with a class.",
  source: ["packages/ui/src/components/popover.tsx"],
  dropped:
    "Data and Account (no data of its own). A command list inside a popover is the Command story's 'In a popover' option.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed: only the trigger" },
    ]),
    side: control.select("Side", ["bottom", "top", "left", "right"], "bottom"),
    align: control.select("Align", ["center", "start", "end"], "center"),
    width: control.select("Width class", Object.keys(widths), "w-72"),
    header: control.select(
      "Header",
      [
        { value: "full", label: "PopoverHeader: title and description" },
        { value: "title", label: "PopoverTitle only" },
        { value: "none", label: "None" },
      ],
      "full",
    ),
    body: control.select(
      "Body",
      [
        { value: "text", label: "Mono text (the startup error)" },
        { value: "form", label: "A field and a button" },
        { value: "none", label: "Nothing" },
      ],
      "text",
    ),
    title: control.text("Title", "Startup error"),
    descriptionText: control.text("Description", "The brain could not start in this space’s machine."),
    bodyText: control.text(
      "Body text",
      "error: exec /usr/local/bin/opencode: no such file or directory\n    at boot (machine.ts:142)\n    exit status 127",
      { multiline: true },
    ),
  },
  presets: [
    {
      label: "Due date link",
      values: { header: "title", body: "form", title: "Link", width: "w-80", align: "start" },
    },
    {
      label: "Everything long",
      values: { title: text.sentences, descriptionText: text.paragraph, bodyText: text.paragraph },
    },
    { label: "Unbreakable", values: { title: text.unbreakable, descriptionText: text.url, bodyText: text.identifier } },
    {
      label: "Auto width, long title",
      values: { width: "w-auto", title: text.sentences, body: "none" },
      note: "w-auto has no cap: a long title stretches the popover across the window. Callers use it only for short content.",
    },
    { label: "Right-to-left", values: { title: shape.rtl, descriptionText: shape.mixed } },
  ],
  render: (ctx) => {
    const header = ctx.get("header")
    return (
      <div style={{ display: "grid", placeItems: "center", height: 640 }}>
        <Popover defaultOpen={ctx.is("state", "open")}>
          <PopoverTrigger render={<Button variant="outline" />}>Details</PopoverTrigger>
          <PopoverContent
            side={ctx.get<"bottom" | "top" | "left" | "right">("side")}
            align={ctx.get<"center" | "start" | "end">("align")}
            className={widths[ctx.get<keyof typeof widths>("width")]}
          >
            {header === "full" ? (
              <PopoverHeader>
                <PopoverTitle>{ctx.text("title")}</PopoverTitle>
                <PopoverDescription>{ctx.text("descriptionText")}</PopoverDescription>
              </PopoverHeader>
            ) : header === "title" ? (
              <PopoverTitle>{ctx.text("title")}</PopoverTitle>
            ) : null}
            {ctx.is("body", "text") ? (
              <p className="max-h-40 overflow-y-auto overscroll-contain font-mono text-xs/5 break-all whitespace-pre-wrap text-muted-foreground">
                {ctx.text("bodyText")}
              </p>
            ) : ctx.is("body", "form") ? (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="popover-url">URL</FieldLabel>
                  <Input id="popover-url" defaultValue="https://linear.app/ren/issue/REN-412" />
                </Field>
                <Button size="sm" className="self-end">
                  Save link
                </Button>
              </FieldGroup>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>
    )
  },
})
