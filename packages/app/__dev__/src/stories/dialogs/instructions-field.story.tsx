import { useState } from "react"
import { InstructionsField } from "../../../../src/components/instructions-field.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const instructions = `# Engineering space

- Open a pull request for every change; never push to \`main\`.
- Run \`bun run test\` in the package you changed before asking for review.
- Name branches after the task: \`renai-35-github-linkback\`.

## Reviews

1. Link the task in the PR description.
2. Ask **Reviewer** for a first pass, then a human.

> Ask in #eng-help when a migration touches billing.`

const memory = `- The staging database is reset every Monday at 06:00 UTC.
- Priya owns the webhook delivery service.
- Customers on the Team plan get 30 days of chat history.`

const uses = {
  organization: {
    label: "Instructions",
    placeholder: "# Organization instructions\n\n- Conventions every agent should follow.",
    empty: undefined,
  },
  space: {
    label: "Space instructions",
    placeholder: "# Space instructions\n\n- How agents should work in this space.",
    empty: undefined,
  },
  memory: { label: "notes/team.md", placeholder: "- One short fact per line", empty: "This file is empty." },
} as const

const contents = {
  instructions,
  memory,
  long: `# ${text.sentences}\n\n${text.paragraph}\n\n${text.paragraph}\n\n- ${text.url}\n- ${text.unbreakable}\n- \`${text.identifier}\``,
  scripts: `# ${shape.rtl}\n\n- ${shape.mixed}\n- ${shape.cjk}\n- ${shape.emoji}\n- ${shape.diacritics}`,
  empty: "",
} as const

function Field(props: {
  use: keyof typeof uses
  value: string
  readOnly: boolean
  outcome: "saved" | "saving" | "failed"
}) {
  const [value, setValue] = useState(props.value)
  const [saving, setSaving] = useState(false)
  const use = uses[props.use]
  return (
    <InstructionsField
      label={use.label}
      value={value}
      placeholder={use.placeholder}
      empty={use.empty}
      readOnly={props.readOnly}
      saving={saving}
      onSave={(next) => {
        setSaving(true)
        if (props.outcome === "saving") return new Promise(() => undefined)
        return new Promise((resolve, reject) =>
          setTimeout(() => {
            setSaving(false)
            if (props.outcome === "failed") reject(new Error("The settings changed since you opened them."))
            else resolve(setValue(next))
          }, 500),
        )
      }}
    />
  )
}

export default story({
  title: "Instructions field",
  section: "Forms",
  description:
    "The markdown block with an Edit button that turns into a plain-text editor: the organization's and a space's instructions, and a memory file. The caller passes the text from its settings or file query and saves it with its own mutation.",
  source: ["packages/app/src/components/instructions-field.tsx"],
  dropped:
    "Data: the caller loads the text before rendering it (its loading state is the caller's). Account is the read-only prop. A failed save keeps the editor open; the error toast is the caller's (General page, Space settings, Memory).",
  width: 640,
  controls: {
    use: control.select(
      "Used for",
      [
        { value: "organization", label: "Organization instructions" },
        { value: "space", label: "Space instructions" },
        { value: "memory", label: "A memory file" },
      ],
      "space",
    ),
    content: control.select(
      "Text",
      [
        { value: "instructions", label: "Instructions (headings, lists, code)" },
        { value: "memory", label: "Memory facts" },
        { value: "long", label: "Long and unbreakable" },
        { value: "scripts", label: "Right-to-left, CJK, emoji" },
        { value: "empty", label: "Empty (the empty line, Edit always shown)" },
      ],
      "instructions",
      { group: "Content" },
    ),
    account: control.account([
      { value: "editor", label: "May edit" },
      { value: "reader", label: "Read only (no Edit button)" },
    ]),
    state: control.state([
      { value: "view", label: "Showing the text" },
      { value: "editing", label: "Editing, unchanged (Save disabled)" },
      { value: "changed", label: "Editing, changed (Save enabled)" },
      { value: "saving", label: "Saving…" },
      { value: "failed", label: "Save failed (editor stays open with the draft)" },
      { value: "saved", label: "Saved (back to the text)" },
    ]),
  },
  presets: [
    { label: "Empty memory file", values: { use: "memory", content: "empty" } },
    {
      label: "Long text, narrow",
      values: { content: "long" },
      width: 360,
      note: "A list item that starts with a link or a long word puts its bullet on a line of its own (Streamdown's list-inside markers). On hover, the Edit button sits over the end of a long first heading.",
    },
    { label: "Editing long text", values: { content: "long", state: "changed" } },
  ],
  render: (ctx) => (
    <Field
      use={ctx.get<keyof typeof uses>("use")}
      value={contents[ctx.get<keyof typeof contents>("content")]}
      readOnly={ctx.is("account", "reader")}
      outcome={ctx.is("state", "saving") ? "saving" : ctx.is("state", "failed") ? "failed" : "saved"}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "view") || ctx.is("account", "reader")) return
    await play.click("text=Edit")
    if (ctx.is("state", "editing")) return
    const editor = await play.find("textarea")
    await play.type(`${(editor as HTMLTextAreaElement).value}\n- Keep answers short.`, editor)
    if (ctx.is("state", "changed")) return
    await play.click("text=Save")
    if (ctx.is("state", "saving")) return
    await play.wait(700)
  },
})
