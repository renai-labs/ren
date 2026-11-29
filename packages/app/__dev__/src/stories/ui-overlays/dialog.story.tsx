import { Button } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@ren/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Spinner } from "@ren/ui/spinner"
import { Textarea } from "@ren/ui/textarea"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const widths = {
  form: undefined,
  confirm: "sm:max-w-sm",
  wide: "sm:max-w-2xl",
  full: "sm:max-w-5xl",
  fit: "sm:max-w-[min(92vw,--spacing(300))]",
  fill: "max-w-none",
} as const

const fields = [
  { label: "Name", value: "Engineering", help: "Shown in the sidebar and in mentions." },
  { label: "Description", value: "Backend, infrastructure and the brain runtime.", help: "" },
  { label: "Slug", value: "engineering", help: "Used in links to this space." },
  { label: "Default agent", value: "planner", help: "Answers new chats unless someone picks another." },
  { label: "Working hours", value: "09:00–18:00 Europe/Berlin", help: "" },
  { label: "Owner", value: "Priya Raman", help: "" },
] as const

export default story({
  title: "Dialog",
  section: "Overlays",
  description:
    "The modal every form, picker and confirmation in the app is built from: Dialog, DialogTrigger, DialogContent (which renders DialogPortal and DialogOverlay), DialogHeader, DialogTitle, DialogDescription, DialogFooter and DialogClose. The caller passes the width as a class; dark mode maps it to one of four widths.",
  source: ["packages/ui/src/components/dialog.tsx"],
  dropped:
    "Data and Account (the dialog has no data; callers decide who may open it). DialogPortal and DialogOverlay are not composed by hand anywhere in the app: DialogContent renders both.",
  overlay: true,
  width: 1280,
  height: 800,
  controls: {
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed: only the trigger" },
      { value: "opened", label: "Opened from its trigger" },
      { value: "saving", label: "Saving: primary busy" },
    ]),
    width: control.select(
      "Width",
      [
        { value: "form", label: "Form (no class, 520px)" },
        { value: "confirm", label: "Confirm (sm:max-w-sm, 420px)" },
        { value: "wide", label: "Wide (sm:max-w-2xl, 750px)" },
        { value: "full", label: "Full (sm:max-w-5xl, 1000px)" },
        { value: "fit", label: "Fit (sm:max-w-[…], own width)" },
        { value: "fill", label: "Fill (max-w-none)" },
      ],
      "form",
    ),
    flush: control.boolean("Flush (p-0, sections pad themselves)", false),
    scroll: control.select(
      "Overflow",
      [
        { value: "whole", label: "The whole dialog scrolls" },
        { value: "body", label: "Only the body scrolls (data-scroll=body)" },
      ],
      "whole",
    ),
    close: control.boolean("Close circle", true),
    description: control.boolean("Description", true),
    footer: control.select(
      "Footer",
      [
        { value: "actions", label: "Cancel and primary" },
        { value: "start", label: "With a tertiary action on the left" },
        { value: "close", label: "Footer close button only (showCloseButton)" },
        { value: "none", label: "None" },
      ],
      "actions",
    ),
    title: control.text("Title", "Edit space"),
    descriptionText: control.text("Description text", "Change how this space appears to its members.", {
      multiline: true,
    }),
    action: control.text("Primary label", "Save changes"),
    count: control.quantity("Fields", 2, [0, 1, 2, 6, 24]),
  },
  presets: [
    {
      label: "Confirm, no body",
      values: {
        width: "confirm",
        count: 0,
        title: "Leave Engineering?",
        descriptionText: "You lose access to its chats and files until someone adds you again.",
        action: "Leave",
      },
    },
    { label: "Long form, body scrolls", values: { count: 24, scroll: "body" } },
    {
      label: "Long form, whole dialog scrolls",
      values: { count: 24, scroll: "whole" },
      note: "The header and its close circle scroll away with the fields; the footer is only reachable at the bottom.",
    },
    {
      label: "Everything long",
      values: { title: text.sentences, descriptionText: text.paragraph, action: text.typical },
    },
    {
      label: "Unbreakable title",
      values: { title: text.unbreakable, descriptionText: text.url },
    },
    { label: "Right-to-left", values: { title: shape.rtl, descriptionText: shape.mixed, action: shape.rtl } },
    { label: "Narrow window", values: { count: 6 }, width: 390, height: 700 },
  ],
  render: (ctx) => {
    const width = widths[ctx.get<keyof typeof widths>("width")]
    const flush = ctx.on("flush")
    const className = [width, flush ? "p-0" : undefined].filter(Boolean).join(" ")
    const count = ctx.number("count")
    const saving = ctx.is("state", "saving")
    const bodyScroll = ctx.is("scroll", "body")
    const pad = flush ? "px-5" : undefined
    const body =
      count === 0 ? null : (
        <FieldGroup data-part="body" className={pad}>
          {Array.from({ length: count }, (_unused, index) => {
            const field = fields[index % fields.length]!
            const id = `dialog-field-${index}`
            const label =
              index < fields.length ? field.label : `${field.label} ${Math.floor(index / fields.length) + 1}`
            return (
              <Field key={id}>
                <FieldLabel htmlFor={id}>{label}</FieldLabel>
                {field.label === "Description" ? (
                  <Textarea id={id} defaultValue={field.value} />
                ) : (
                  <Input id={id} defaultValue={field.value} />
                )}
                {field.help ? <FieldDescription>{field.help}</FieldDescription> : null}
              </Field>
            )
          })}
        </FieldGroup>
      )
    const footer = ctx.is("footer", "none") ? null : ctx.is("footer", "close") ? (
      <DialogFooter showCloseButton className={pad} />
    ) : (
      <DialogFooter className={flush ? "px-4 pb-4" : undefined}>
        {ctx.is("footer", "start") ? (
          <Button variant="ghost" data-footer="start" data-tone="destructive">
            Delete space
          </Button>
        ) : null}
        <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
        <Button disabled={saving}>
          {saving ? <Spinner data-icon="inline-start" /> : null}
          {ctx.text("action")}
        </Button>
      </DialogFooter>
    )
    const content = (
      <DialogContent
        className={className || undefined}
        showCloseButton={ctx.on("close")}
        data-scroll={bodyScroll ? "body" : undefined}
      >
        <DialogHeader className={flush ? "p-4 pb-0" : undefined}>
          <DialogTitle>{ctx.text("title")}</DialogTitle>
          {ctx.on("description") ? <DialogDescription>{ctx.text("descriptionText")}</DialogDescription> : null}
        </DialogHeader>
        {body}
        {footer}
      </DialogContent>
    )
    if (ctx.is("state", "closed", "opened"))
      return (
        <div className="p-6">
          <Dialog>
            <DialogTrigger render={<Button variant="outline" />}>Edit space</DialogTrigger>
            {content}
          </Dialog>
        </div>
      )
    return (
      <Dialog open onOpenChange={() => undefined}>
        {content}
      </Dialog>
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "opened")) await play.click("[data-slot=dialog-trigger]")
  },
})
