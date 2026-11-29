import { Button } from "@ren/ui/button"
import { useState } from "react"
import { TaskAgentPicker, TaskPersonPicker } from "../../../../src/components/assignee-picker.js"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const space = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const me = "usr_01M8A7MYNSJVW4BMJ39W6H0WHC"
const organization = "GET /auth/organization/get-full-organization"
const agents = "GET /agents"

interface Member {
  id: string
  userId: string
  user: { id: string; name: string; email: string; image: string | null }
}
interface Organization {
  members: Member[]
}
interface AgentPage {
  items: Array<{ id: string; name: string }>
  total: number
}

const names = {
  typical: people.map((person) => person.name),
  long: [people[5].name, text.unbreakable, text.sentences, text.identifier],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

function People(props: { value: string | null }) {
  const [value, setValue] = useState(props.value)
  return (
    <TaskPersonPicker value={value} trigger={<Button variant="outline" />} onChange={setValue}>
      {value ? "Assigned" : "Assignee"}
    </TaskPersonPicker>
  )
}

function Agents(props: { value: string | null }) {
  const [value, setValue] = useState(props.value)
  return (
    <TaskAgentPicker value={value} spaceId={space} trigger={<Button variant="outline" />} onChange={setValue}>
      {value ? "Agent set" : "Agent"}
    </TaskAgentPicker>
  )
}

export default story({
  title: "Assignee and agent pickers",
  section: "Pickers",
  description:
    "The popovers that set a task's assignee (organization members) and its agent (the space's agents). They open from the task page's properties, the task row and the new task dialog; the options load when the popover opens.",
  source: ["packages/app/src/components/assignee-picker.tsx"],
  dropped: "Account: every member may assign; whether a task can be changed is the caller's rule.",
  controls: {
    kind: control.select("Picker", ["people", "agents"], "people"),
    assigned: control.boolean("Someone is assigned", false, { when: { kind: ["people"] } }),
    state: control.state([
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
      { value: "no-match", label: "Open, search matches nothing" },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Still loading" },
      {
        value: "failed",
        label: "Failed to load",
        throws: true,
        note: "The picker has no error state of its own: a failed load throws to the page, whose error screen replaces everything. In the app the lists are usually cached before the popover opens.",
      },
    ]),
    count: control.quantity("Options", 6, [0, 1, 6, 60]),
    names: control.select("Names", ["typical", "long", "scripts"], "typical", { group: "Content" }),
  },
  api: (ctx) => {
    const list = names[ctx.get<keyof typeof names>("names")]
    const count = ctx.number("count")
    const loading = ctx.is("data", "loading")
    const failed = ctx.is("data", "failed")
    return {
      [organization]: loading
        ? pending
        : failed
          ? fail("UnavailableError", "The server is restarting.")
          : async () => {
              const body = await recorded<Organization>(organization)
              const members = Array.from({ length: Math.max(1, count) }, (_unused, index) => {
                const member = body.members[index % body.members.length]!
                if (index === 0) return member
                const suffix = index < list.length ? "" : ` ${index + 1}`
                return {
                  ...member,
                  id: `${member.id}-${index}`,
                  userId: `${member.userId}-${index}`,
                  user: {
                    ...member.user,
                    id: `${member.userId}-${index}`,
                    name: `${list[index % list.length]}${suffix}`,
                  },
                }
              })
              return { ...body, members }
            },
      [agents]: loading
        ? pending
        : failed
          ? fail("UnavailableError", "The server is restarting.")
          : async () => {
              const body = await recorded<AgentPage>(agents)
              const items = Array.from({ length: count }, (_unused, index) => {
                const agent = body.items[index % body.items.length]!
                return index < body.items.length && ctx.is("names", "typical")
                  ? agent
                  : {
                      ...agent,
                      id: `${agent.id}-${index}`,
                      name: ctx.is("names", "typical") ? `${agent.name}-${index + 1}` : list[index % list.length]!,
                    }
              })
              return { ...body, items, total: items.length }
            },
    }
  },
  render: (ctx) =>
    ctx.is("kind", "agents") ? <Agents value={null} /> : <People value={ctx.on("assigned") ? me : null} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("[data-slot=popover-trigger]")
    if (!ctx.is("state", "no-match") || !ctx.is("data", "loaded")) return
    await play.find("[data-slot=command-input]")
    await play.type("zzzz", "[data-slot=command-input]")
  },
})
