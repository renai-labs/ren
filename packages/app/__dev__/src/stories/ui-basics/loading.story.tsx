import { IconDots } from "@tabler/icons-react"
import { Avatar, AvatarFallback } from "@ren/ui/avatar"
import { Button } from "@ren/ui/button"
import { Field, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Loading } from "@ren/ui/loading"
import { Skeleton } from "@ren/ui/skeleton"
import { Spinner } from "@ren/ui/spinner"
import { initials } from "../../../../src/lib/format.js"
import { people, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

function Rows(props: { count: number; title: string }) {
  return (
    <ul className="flex flex-col gap-1">
      {Array.from({ length: props.count }, (_unused, index) => {
        const person = people[index % people.length]!
        return (
          <li key={index} className="flex items-center gap-3 rounded-lg px-2 py-2">
            <Avatar size="sm">
              <AvatarFallback>{initials(person.name)}</AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{index === 0 ? props.title : person.name}</span>
              <span className="truncate text-xs text-muted-foreground">{person.email}</span>
            </div>
            <Button variant="ghost" size="icon-sm" aria-label="More">
              <IconDots />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

function Form() {
  return (
    <FieldGroup>
      {["Email", "Password"].map((name) => (
        <Field key={name}>
          <FieldLabel>{name}</FieldLabel>
          <Input aria-label={name} readOnly />
        </Field>
      ))}
      <Button className="w-full">Continue</Button>
    </FieldGroup>
  )
}

export default story({
  title: "Loading",
  section: "Primitives",
  description:
    "The skeleton the app draws while a page or panel waits for data: Loading traces the real layout it wraps (rows, forms, cards) and LoadingProvider, mounted once at the app root, holds it back for 150ms so a fast load never flashes. Used by 60 loading states across the app.",
  source: ["packages/ui/src/components/loading.tsx"],
  dropped:
    "Data and Account: what it wraps is the caller's. A load that finishes under 150ms shows nothing at all, so it has no state of its own here.",
  width: 480,
  controls: {
    state: control.state(
      [
        { value: "loading", label: "Loading (skeleton)" },
        { value: "loaded", label: "Loaded (content)" },
      ],
      "loading",
    ),
    shape: control.select(
      "Wraps",
      [
        { value: "rows", label: "A list of rows" },
        { value: "form", label: "A form" },
      ],
      "rows",
    ),
    count: control.quantity("Rows", 4, [1, 4, 12], { when: { shape: ["rows"] } }),
    label: control.text("Screen reader label", "Loading members", { group: "Props" }),
    title: control.text("First row", people[0].name, { when: { shape: ["rows"] } }),
  },
  presets: [
    { label: "Auth form", values: { shape: "form", label: "Loading account" } },
    { label: "Long first row", values: { title: text.sentences, state: "loaded" }, width: 320 },
  ],
  render: (ctx) => (
    <Loading loading={ctx.is("state", "loading")} label={ctx.text("label")}>
      {ctx.is("shape", "form") ? <Form /> : <Rows count={ctx.number("count")} title={ctx.text("title")} />}
    </Loading>
  ),
})

export const Placeholder = story({
  title: "Skeleton block",
  section: "Primitives",
  description:
    "A plain pulsing block for a box whose size is known but whose content is not: the text file preview in a chat's outputs while it downloads.",
  source: ["packages/ui/src/components/skeleton.tsx"],
  dropped: "Data, Account and Content (it shows nothing). The traced skeletons are the Loading story.",
  width: 480,
  controls: {
    shape: control.select(
      "Shape",
      [
        { value: "preview", label: "File preview (h-40, square corners)" },
        { value: "line", label: "A line of text" },
        { value: "circle", label: "An avatar" },
      ],
      "preview",
    ),
  },
  render: (ctx) =>
    ctx.is("shape", "preview") ? (
      <Skeleton className="h-40 rounded-none bg-muted/30" />
    ) : ctx.is("shape", "line") ? (
      <Skeleton className="h-4 w-2/3" />
    ) : (
      <Skeleton className="size-8 rounded-full" />
    ),
})

export const Busy = story({
  title: "Spinner",
  section: "Primitives",
  description:
    "The turning glyph for work in progress: inside a button while it saves, beside “Loading…” in a picker or panel, in place of an icon while a row updates.",
  source: ["packages/ui/src/components/spinner.tsx"],
  dropped: "Data and Account (no data). Content: the label beside it is the caller's.",
  controls: {
    place: control.select(
      "Where",
      [
        { value: "alone", label: "Alone" },
        { value: "label", label: "Beside a label" },
        { value: "button", label: "In a button (busy)" },
      ],
      "alone",
    ),
    size: control.select("Size", ["size-3", "size-4", "size-5", "size-6"], "size-4"),
    label: control.text("Label", "Loading apps…", { when: { place: ["label", "button"] } }),
  },
  presets: [{ label: "Saving button", values: { place: "button", label: "Saving" } }],
  render: (ctx) =>
    ctx.is("place", "button") ? (
      <Button disabled>
        <Spinner data-icon="inline-start" />
        {ctx.text("label")}
      </Button>
    ) : ctx.is("place", "label") ? (
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className={ctx.get("size")} />
        {ctx.text("label")}
      </span>
    ) : (
      <Spinner className={ctx.get("size")} />
    ),
})
