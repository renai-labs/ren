import { ChannelOrigin } from "../../../../src/features/session/channel-origin.js"
import { people, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const threads = {
  slack: "https://example.slack.com/archives/C08EXPORT/p1795680414435",
  linear: "https://linear.app/example/issue/ENG-412/csv-export-times-out",
  github: "https://github.com/example/app/pull/1284",
} as const

const places = { slack: "#support-escalations", linear: "ENG-412", github: "example/app#1284" } as const

type Provider = keyof typeof threads

export default story({
  title: "Channel origin",
  section: "Chat",
  description:
    "The line above a message that came from Slack, Linear or GitHub: who sent it, where, and a link back to the thread. It reads the message's channel origin.",
  source: ["packages/app/src/features/session/channel-origin.tsx"],
  dropped: "Data and Account: it renders the origin it is given and has no state of its own.",
  width: 640,
  controls: {
    provider: control.select("Channel", ["slack", "linear", "github"], "slack"),
    started: control.select(
      "How it started",
      [
        { value: "mention", label: "Someone mentioned Ren" },
        { value: "trigger", label: "A trigger, nobody mentioned Ren" },
      ],
      "mention",
    ),
    handle: control.select(
      "Sender handle",
      [
        { value: "none", label: "No handle" },
        { value: "same", label: "Handle equals the name" },
        { value: "different", label: "Name and handle" },
      ],
      "different",
    ),
    link: control.boolean("Thread link", true),
    sender: control.text("Sender", people[0].name),
    place: control.text("Place", places.slack),
    trigger: control.text("Trigger", "Pull request ready for review", { when: { started: ["trigger"] } }),
  },
  presets: [
    { label: "Linear issue", values: { provider: "linear", place: places.linear, sender: people[2].name } },
    {
      label: "GitHub trigger",
      values: { provider: "github", started: "trigger", place: places.github, handle: "same" },
    },
    {
      label: "Long names, narrow",
      values: { sender: people[5].name, place: text.identifier, started: "trigger", trigger: text.sentences },
      width: 360,
    },
    { label: "Unbreakable place", values: { place: text.unbreakable }, width: 360 },
    { label: "Right-to-left", values: { sender: shape.rtl, place: shape.mixed } },
  ],
  render: (ctx) => {
    const provider = ctx.get<Provider>("provider")
    const sender = ctx.text("sender")
    const handle = { none: undefined, same: sender, different: "priya" }[
      ctx.get<"none" | "same" | "different">("handle")
    ]
    return (
      <div className="flex flex-col">
        <ChannelOrigin
          origin={{
            provider,
            place: ctx.text("place"),
            sender,
            ...(handle ? { handle } : {}),
            ...(ctx.on("link") ? { threadUrl: threads[provider] } : {}),
            ...(ctx.is("started", "trigger") ? { trigger: ctx.text("trigger") } : {}),
          }}
        />
      </div>
    )
  },
})
