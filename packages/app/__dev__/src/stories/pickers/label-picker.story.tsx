import type { LabelInfo } from "@ren/client"
import { IconPlus, IconTag } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { useState } from "react"
import { LabelPicker } from "../../../../src/components/label-picker.js"
import { LabelBadge } from "../../../../src/components/task-meta.js"
import { after, fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const support = "spc_01M8BC4VT9R2JRNHE02XKFH9MM"
const labelsKey = "GET /labels?page=1&pageSize=100"

interface LabelPage {
  items: LabelInfo[]
  total: number
}

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier, text.sentences],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

const chosen = {
  none: [],
  some: ["bug", "security"],
  many: ["bug", "design", "docs", "feature", "infra", "onboarding", "performance", "security"],
} as const

function labelsOf(items: ReadonlyArray<LabelInfo>, ctx: Ctx): LabelInfo[] {
  const replaced = names[ctx.get<keyof typeof names>("names")]
  const count = ctx.number("count")
  return Array.from({ length: count }, (_unused, index) => {
    const label = items[index % items.length]!
    const name = replaced ? replaced[index % replaced.length]! : label.name
    return index < items.length && !replaced
      ? label
      : {
          ...label,
          id: `${label.id.slice(0, -3)}${String(index).padStart(3, "0")}`,
          name: index >= (replaced ?? items).length ? `${name} ${index + 1}` : name,
        }
  })
}

function Labels(props: { value: ReadonlyArray<string>; where: "task" | "newTask" }) {
  const [value, setValue] = useState<ReadonlyArray<string>>(props.value)
  return props.where === "task" ? (
    <span className="flex items-center gap-1">
      {value.map((name) => (
        <LabelBadge key={name} name={name} />
      ))}
      <LabelPicker
        value={value}
        spaceId={support}
        onChange={setValue}
        trigger={<Button variant="ghost" size={value.length > 0 ? "icon" : "default"} aria-label="Add label" />}
      >
        {value.length > 0 ? <IconPlus /> : <IconTag />}
        {value.length > 0 ? null : "Add label"}
      </LabelPicker>
    </span>
  ) : (
    <LabelPicker
      value={value}
      spaceId={support}
      onChange={setValue}
      trigger={
        <Button
          variant="outline"
          size="sm"
          aria-label={value.length === 0 ? "Labels" : `Labels: ${value.join(", ")}`}
          className="rounded-full px-3"
        />
      }
    >
      <IconTag />
      {value.length === 0 ? "Labels" : value.join(", ")}
    </LabelPicker>
  )
}

export default story({
  title: "Label picker",
  section: "Pickers",
  description:
    "The searchable checklist that adds and removes a task's labels, and creates a label from what you typed. It opens from Add label on the task page and from Labels in the new task dialog; the labels are the organization's and the space's, from GET /labels, and a new one is POST /labels.",
  source: ["packages/app/src/components/label-picker.tsx"],
  dropped:
    "Account: any member who can change the task may create labels; a read-only task renders no picker (the caller's rule). The badges beside the task page's trigger are the real LabelBadge, without the label colours the task carries.",
  controls: {
    where: control.select(
      "Where",
      [
        { value: "task", label: "Task page: Add label" },
        { value: "newTask", label: "New task dialog: Labels" },
      ],
      "task",
    ),
    value: control.select(
      "Labels on the task",
      [
        { value: "none", label: "None" },
        { value: "some", label: "Two (bug, security)" },
        { value: "many", label: "Eight" },
      ],
      "some",
    ),
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
      { value: "search", label: "Open, searching “se” (matches)" },
      { value: "existing", label: "Open, typed an existing name (“bug”): no Create" },
      { value: "create", label: "Open, typed a new name: Create “release”" },
      { value: "creating", label: "Creating the label (spinner, disabled)" },
      { value: "created", label: "Created: the new label is checked, search cleared" },
      { value: "createFailed", label: "Create failed (toast, fades after 4 s; typed name kept)" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Still loading (spinner in the popover)" },
      {
        value: "failed",
        label: "Failed to load",
        throws: true,
        note: "No error state of its own: the failure throws to the page's error screen.",
      },
    ]),
    count: control.quantity("Labels", 13, [0, 1, 13, 80], {
      help: "Includes the two system labels (ren-fix, ren-improve) the recording has.",
    }),
    names: control.select("Label names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    { label: "No labels yet", values: { count: 0, value: "none" } },
    { label: "New task dialog, eight chosen", values: { where: "newTask", value: "many", state: "closed" } },
    {
      label: "Long names",
      values: { names: "long" },
      note: "Names truncate in the 288px popover; the full name is in the item's accessible name.",
    },
  ],
  api: (ctx) => {
    const created: LabelInfo[] = []
    return {
      "GET /labels": ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "failed")
          ? () => fail("UnavailableError", "The server is restarting.")
          : async () => {
              const body = await recorded<LabelPage>(labelsKey)
              const items = [...labelsOf(body.items, ctx), ...created]
              return { ...body, items, total: items.length }
            },
      "POST /labels": ctx.is("state", "creating")
        ? pending
        : ctx.is("state", "createFailed")
          ? () => after(300, fail("ConflictError", "A label with this name already exists in the space."))
          : (request: MockRequest) => {
              const name =
                typeof request.body === "object" && request.body !== null && "name" in request.body
                  ? String(request.body.name)
                  : "release"
              const label: LabelInfo = {
                id: "lbl_01M8BC823HAC4YNZ35FKCRVC99",
                name,
                color: null,
                isSystem: false,
                organizationId: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
                spaceId: support,
                createdAt: "2026-11-28T10:00:00.000Z",
                updatedAt: "2026-11-28T10:00:00.000Z",
                archivedAt: null,
              }
              created.push(label)
              return after(300, label)
            },
    }
  },
  render: (ctx) => {
    const value = chosen[ctx.get<keyof typeof chosen>("value")]
    return (
      <Labels
        key={`${ctx.get("value")}-${ctx.get("where")}`}
        value={value}
        where={ctx.is("where", "newTask") ? "newTask" : "task"}
      />
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-slot=popover-trigger]")
    if (!ctx.is("data", "loaded") || ctx.is("state", "open")) return
    const input = await play.find("[data-slot=command-input]")
    const typed = ctx.is("state", "search") ? "se" : ctx.is("state", "existing") ? "bug" : "release"
    await play.type(typed, input)
    if (ctx.is("state", "search", "existing", "create")) return
    await play.click(await play.find('[data-slot=command-item][data-value^="create "]'))
    if (ctx.is("state", "created")) await play.wait(600)
  },
})
