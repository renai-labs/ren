import { useState } from "react"
import type { SessionVcs } from "@ren/schema/session/vcs"
import { ProjectPicker } from "../../../../src/features/session/project-picker.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const repositories = [
  { path: "ren/", branch: "renai-35-github-linkback" },
  { path: "billing/", branch: "main" },
  { path: "docs/", branch: "fix/webhook-retries" },
  { path: "infra/terraform/", branch: "main" },
  { path: "iron-proxy/", branch: "egress-allowlist" },
] as const

function Picker(props: { list: ReadonlyArray<SessionVcs.Project>; current: string }) {
  const [current, setCurrent] = useState(props.current)
  return (
    <ProjectPicker
      projects={{
        list: props.list,
        current,
        choose: setCurrent,
        reveal: () => undefined,
        refresh: () => undefined,
      }}
    />
  )
}

export default story({
  title: "Project picker",
  section: "Chat",
  description:
    "The folder switcher in the header of the workspace panel's Files and Changes tabs: the chat folder and each git repository in it, with its branch. The list comes from the chat's live state (the brain's git projects).",
  source: ["packages/app/src/features/session/project-picker.tsx"],
  dropped:
    "Data and Account: the list is live chat state passed in, with no request or role. A chat folder with no repository renders nothing (the panel header shows no picker).",
  controls: {
    current: control.select(
      "Current",
      [
        { value: "folder", label: "Chat folder" },
        { value: "first", label: "First repository" },
        { value: "last", label: "Last repository" },
      ],
      "first",
    ),
    branches: control.select(
      "Branches",
      [
        { value: "shown", label: "Each repository on a branch" },
        { value: "none", label: "No branch (detached or unknown)" },
      ],
      "shown",
    ),
    state: control.state(
      [
        { value: "open", label: "Menu open" },
        { value: "closed", label: "Closed" },
      ],
      "open",
    ),
    count: control.quantity("Repositories", 3, [1, 3, 5, 30]),
    name: control.text("First repository's folder", "ren/"),
    branch: control.text("First repository's branch", "renai-35-github-linkback"),
  },
  presets: [
    {
      label: "Long folder and branch, narrow",
      values: { name: `${text.identifier}/`, branch: text.unbreakable, state: "closed" },
      width: 200,
    },
    { label: "Long folder and branch, menu", values: { name: `${text.url}/`, branch: text.identifier } },
    { label: "Right-to-left folder", values: { name: `${shape.rtl}/`, branch: shape.mixed } },
  ],
  render: (ctx) => {
    const list: SessionVcs.Project[] = [
      { path: "" },
      ...Array.from({ length: ctx.number("count") }, (_unused, index) => {
        const sample = repositories[index % repositories.length]!
        const round = Math.floor(index / repositories.length)
        const path =
          index === 0 ? ctx.text("name") || "ren/" : round === 0 ? sample.path : `${sample.path.slice(0, -1)}-${round}/`
        const branch = index === 0 ? ctx.text("branch") : sample.branch
        return ctx.is("branches", "none") || !branch ? { path } : { path, branch }
      }),
    ]
    const current = ctx.is("current", "folder") ? "" : ctx.is("current", "first") ? list[1]!.path : list.at(-1)!.path
    return <Picker key={`${current}:${list.length}`} list={list} current={current} />
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click('[aria-label^="Project: "]')
    await play.find("[role=menu]")
  },
})
