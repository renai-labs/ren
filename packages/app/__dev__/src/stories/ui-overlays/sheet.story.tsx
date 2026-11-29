import { IconKey } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@ren/ui/sheet"
import { Spinner } from "@ren/ui/spinner"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const fields = [
  { label: "Name", value: "GitHub deploy key", help: "Only admins of this space see the value." },
  { label: "Environment variable", value: "GITHUB_DEPLOY_KEY", help: "Agents read it under this name." },
  { label: "Host", value: "api.github.com", help: "" },
  { label: "Header", value: "Authorization", help: "Sent with every request to the host." },
] as const

export default story({
  title: "Sheet",
  section: "Overlays",
  description:
    "The side panel for credentials, keys, the mobile sidebar and app details: Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter and SheetClose. Dark mode floats it 8px off the edges with a 44px header bar.",
  source: ["packages/ui/src/components/sheet.tsx"],
  dropped: "Data and Account (the sheet has no data; callers decide who may open it).",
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
    side: control.select("Side", ["right", "left", "top", "bottom"], "right"),
    close: control.boolean("Close circle", true),
    icon: control.boolean("Icon in the title", true),
    description: control.boolean("Description", true),
    footer: control.boolean("Footer", true),
    title: control.text("Title", "New key"),
    descriptionText: control.text(
      "Description text",
      "Agents in Engineering can use this key. Its value is never shown again after you save.",
      { multiline: true },
    ),
    count: control.quantity("Fields", 2, [0, 1, 2, 4, 24]),
  },
  presets: [
    { label: "Long form", values: { count: 24 } },
    { label: "Everything long", values: { title: text.sentences, descriptionText: text.paragraph } },
    {
      label: "Unbreakable",
      values: { title: text.unbreakable, descriptionText: text.url },
      note: "Light mode only: the header keeps no room for the close circle, so a title that wraps runs under it.",
    },
    { label: "Right-to-left", values: { title: shape.rtl, descriptionText: shape.mixed } },
    { label: "Narrow window", values: {}, width: 390, height: 700 },
  ],
  render: (ctx) => {
    const count = ctx.number("count")
    const saving = ctx.is("state", "saving")
    const content = (
      <SheetContent side={ctx.get<"right" | "left" | "top" | "bottom">("side")} showCloseButton={ctx.on("close")}>
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            {ctx.on("icon") ? <IconKey className="size-4 text-muted-foreground" /> : null}
            {ctx.text("title")}
          </SheetTitle>
          {ctx.on("description") ? <SheetDescription>{ctx.text("descriptionText")}</SheetDescription> : null}
        </SheetHeader>
        {count === 0 ? null : (
          <FieldGroup className="min-h-0 flex-1 overflow-y-auto px-4">
            {Array.from({ length: count }, (_unused, index) => {
              const field = fields[index % fields.length]!
              const id = `sheet-field-${index}`
              return (
                <Field key={id}>
                  <FieldLabel htmlFor={id}>
                    {index < fields.length ? field.label : `${field.label} ${Math.floor(index / fields.length) + 1}`}
                  </FieldLabel>
                  <Input id={id} defaultValue={field.value} />
                  {field.help ? <FieldDescription>{field.help}</FieldDescription> : null}
                </Field>
              )
            })}
          </FieldGroup>
        )}
        {ctx.on("footer") ? (
          <SheetFooter className="flex-row">
            <SheetClose render={<Button type="button" variant="ghost" />}>Cancel</SheetClose>
            <Button disabled={saving}>
              {saving ? <Spinner data-icon="inline-start" /> : null}
              Save key
            </Button>
          </SheetFooter>
        ) : null}
      </SheetContent>
    )
    if (ctx.is("state", "closed", "opened"))
      return (
        <div className="p-6">
          <Sheet>
            <SheetTrigger render={<Button variant="outline" />}>New key</SheetTrigger>
            {content}
          </Sheet>
        </div>
      )
    return (
      <Sheet open onOpenChange={() => undefined}>
        {content}
      </Sheet>
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "opened")) await play.click("[data-slot=sheet-trigger]")
  },
})
