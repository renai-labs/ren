import type { SpacePage } from "@ren/client"
import { useState } from "react"
import { SpacesField } from "../../../../src/components/spaces-field.js"
import { useRecorded } from "../../kit/data.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const general = "spc_01M8A7MYPNFBJFSVFP6BQCXJH8"

const names = {
  recorded: undefined,
  long: [text.typical, text.unbreakable, text.identifier, text.sentences],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

interface Space {
  readonly id: string
  readonly name: string
}

function spacesOf(all: SpacePage["items"], ctx: Ctx): Space[] {
  const joined = all.filter((space) => space.membershipId !== null && space.kind !== "private")
  const replaced = names[ctx.get<keyof typeof names>("names")]
  return Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const space = joined[index % joined.length]!
    const base = replaced ? replaced[index % replaced.length]! : space.name
    const round = replaced ? index >= replaced.length : index >= joined.length
    return {
      id: index < joined.length ? space.id : `${space.id.slice(0, -3)}${String(index).padStart(3, "0")}`,
      name: round ? `${base} ${index + 1}` : base,
    }
  })
}

function Field(props: {
  spaces: ReadonlyArray<Space>
  picked: ReadonlySet<string>
  locked: ReadonlySet<string> | undefined
  every: boolean | undefined
}) {
  const [picked, setPicked] = useState(props.picked)
  const [every, setEvery] = useState(props.every ?? false)
  return (
    <SpacesField
      spaces={props.spaces}
      picked={picked}
      onPick={setPicked}
      locked={props.locked}
      every={props.every === undefined ? undefined : { checked: every, onChange: setEvery }}
    />
  )
}

function Story(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const spaces = spacesOf(useRecorded<SpacePage>("GET /spaces?page=1&pageSize=100").items, ctx)
  const picked = new Set(
    ctx.is("picked", "none") ? [] : ctx.is("picked", "all") ? spaces.map((space) => space.id) : spaces.slice(1, 3).map((space) => space.id),
  )
  return (
    <Field
      key={JSON.stringify(ctx.values)}
      spaces={spaces}
      picked={picked}
      locked={ctx.is("caller", "invite", "addMember") ? new Set([general]) : undefined}
      every={ctx.is("caller", "share") ? ctx.on("every") : undefined}
    />
  )
}

export default story({
  title: "Spaces field",
  section: "Pickers",
  description:
    "The searchable list of spaces with a switch each, inside dialogs that grant access to several spaces at once: an invite link and Add member (General locked on), Add to spaces on the members page, and an app's sharing (with Every space). The caller passes the spaces; here they are the recorded shared spaces.",
  source: ["packages/app/src/components/spaces-field.tsx"],
  dropped:
    "Data: the field takes its spaces as props and never loads them. Account: the caller decides who sees it and which spaces are offered.",
  width: 440,
  controls: {
    caller: control.select(
      "Where",
      [
        { value: "invite", label: "Invite link (General locked)" },
        { value: "addMember", label: "Add member (General locked)" },
        { value: "addSpaces", label: "Add to spaces (plain)" },
        { value: "share", label: "Share an app (Every space switch)" },
      ],
      "invite",
    ),
    every: control.boolean("Every space is on", false, {
      when: { caller: ["share"] },
      help: "On: every switch is on and disabled.",
    }),
    picked: control.select(
      "Switched on",
      [
        { value: "none", label: "None" },
        { value: "some", label: "Two spaces" },
        { value: "all", label: "Every space" },
      ],
      "some",
    ),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "search", label: "Searching “eng”" },
      { value: "noMatch", label: "Search matches nothing" },
      { value: "scrolled", label: "List scrolled to the middle (fades at both edges)" },
    ]),
    count: control.quantity("Spaces", 5, [0, 1, 5, 40], {
      help: "0 cannot happen: every caller has at least General, or hides the field.",
    }),
    names: control.select("Space names", ["recorded", "long", "scripts"], "recorded", { group: "Content" }),
  },
  presets: [
    { label: "Share an app, every space", values: { caller: "share", every: true } },
    { label: "Forty spaces", values: { count: 40, state: "scrolled" } },
    { label: "Long names", values: { names: "long" }, note: "Names truncate before the lock and the switch." },
    { label: "Long names, narrow", values: { names: "long" }, width: 320 },
  ],
  render: (ctx) => <Story ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "idle")) return
    if (ctx.is("state", "scrolled")) {
      const list = await play.find("[data-slot=field] .overflow-y-auto")
      list.scrollTop = (list.scrollHeight - list.clientHeight) / 2
      list.dispatchEvent(new Event("scroll"))
      return
    }
    await play.type(ctx.is("state", "search") ? "eng" : "zzzz", 'input[aria-label="Search spaces"]')
  },
})
