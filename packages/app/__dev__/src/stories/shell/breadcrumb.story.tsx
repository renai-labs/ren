import { IconCube } from "@tabler/icons-react"
import { Breadcrumb } from "../../../../src/components/breadcrumb.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const ancestorTexts = ["Engineering", "Branch name slugify function with tests", "Subagent: write the tests", "Review"]

export default story({
  title: "Breadcrumb (page bar)",
  section: "Shell",
  description:
    "The bar at the top of a chat and a task (Breadcrumb.Header holding Breadcrumb.Root): the ancestors (a space, a parent chat as a Breadcrumb.Action button) then the current page, either a plain heading or a title you can rename in place (Breadcrumb.Editable). The caller passes the text.",
  source: ["packages/app/src/components/breadcrumb.tsx"],
  dropped: "Data and Account: the caller passes the text and decides whether the title can be renamed.",
  width: 900,
  controls: {
    part: control.select(
      "Part",
      [
        { value: "bar", label: "Whole page bar (Header + Root)" },
        { value: "root", label: "Ancestors and page (Root)" },
        { value: "action", label: "Parent chat button (Action)" },
        { value: "editable", label: "Renamable title (Editable)" },
        { value: "header", label: "Bar container (Header)" },
      ],
      "bar",
    ),
    ancestors: control.quantity("Ancestors", 1, [0, 1, 2, 4]),
    parent: control.boolean("Last ancestor is a parent chat (button)", false),
    current: control.select(
      "Current page",
      [
        { value: "editable", label: "Renamable title (Editable)" },
        { value: "plain", label: "Plain heading" },
      ],
      "editable",
    ),
    hideOnPhone: control.boolean("Hide ancestors under 768px (ancestorsFrom md)", false),
    state: control.state([
      { value: "idle", label: "Idle" },
      { value: "editing", label: "Renaming the title" },
    ]),
    title: control.text("Title", "HMAC-SHA256 webhook verification in TypeScript and Python"),
    ancestor: control.text("First ancestor", "Engineering"),
  },
  presets: [
    {
      label: "Long title, narrow",
      values: { title: text.sentences, ancestors: 2, parent: true },
      width: 420,
      note: "Ancestors never shrink: the title gets what is left and truncates.",
    },
    { label: "Unbreakable ancestor", values: { ancestor: text.unbreakable, ancestors: 2 }, width: 600 },
    { label: "Right-to-left", values: { title: shape.rtl, ancestor: shape.mixed } },
    { label: "Phone, ancestors hidden", values: { hideOnPhone: true, ancestors: 2 }, width: 390 },
  ],
  render: (ctx) => {
    const count = ctx.number("ancestors")
    const ancestors = Array.from({ length: count }, (_unused, index) => {
      const label = index === 0 ? ctx.text("ancestor") : (ancestorTexts[index % ancestorTexts.length] ?? "")
      const last = index === count - 1
      return {
        key: `ancestor-${index}`,
        content:
          last && ctx.on("parent") ? (
            <Breadcrumb.Action onClick={() => undefined}>{label}</Breadcrumb.Action>
          ) : (
            <span className="flex items-center gap-1.5">
              {index === 0 ? <IconCube className="size-4" /> : null}
              {label}
            </span>
          ),
      }
    })
    const editable = (
      <Breadcrumb.Editable
        value={ctx.text("title")}
        label="Chat title"
        placeholder="New chat"
        editing={ctx.is("state", "editing") ? true : undefined}
        onCommit={() => Promise.resolve()}
      />
    )
    const current = ctx.is("current", "editable") ? editable : <h2>{ctx.text("title")}</h2>
    if (ctx.is("part", "action"))
      return <Breadcrumb.Action onClick={() => undefined}>{ctx.text("ancestor")}</Breadcrumb.Action>
    if (ctx.is("part", "editable")) return editable
    if (ctx.is("part", "header"))
      return (
        <Breadcrumb.Header>
          <h2>{ctx.text("title")}</h2>
        </Breadcrumb.Header>
      )
    if (ctx.is("part", "root"))
      return (
        <Breadcrumb.Root ancestors={ancestors} {...(ctx.on("hideOnPhone") ? { ancestorsFrom: "md" as const } : {})}>
          {current}
        </Breadcrumb.Root>
      )
    return (
      <Breadcrumb.Header>
        <Breadcrumb.Root ancestors={ancestors} {...(ctx.on("hideOnPhone") ? { ancestorsFrom: "md" as const } : {})}>
          {current}
        </Breadcrumb.Root>
      </Breadcrumb.Header>
    )
  },
})
