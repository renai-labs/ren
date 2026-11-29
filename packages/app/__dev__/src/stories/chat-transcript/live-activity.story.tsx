import { LiveActivity, Narration, type LiveLine } from "../../../../src/features/session/live-activity.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const github = "app_01M8BC2C8JCC6XMGDGC41MSMGV"

const lines: Readonly<Record<LiveLine["kind"], string>> = {
  thinking: "Thinking",
  starting: "Starting your computer",
  waiting: "Waiting for your answer",
  command: "Running bun tests",
  file: "Reading slugify.ts",
  edit: "Editing slugify.test.ts",
  search: "Searching for the tone guide",
  web: "Fetching the Bun test docs",
  agent: "Reviewer is checking the diff",
  ren: "Listing agents",
  tool: "Creating a GitHub pull request",
}

const kinds: ReadonlyArray<LiveLine["kind"]> = [
  "thinking",
  "starting",
  "waiting",
  "command",
  "file",
  "edit",
  "search",
  "web",
  "agent",
  "ren",
  "tool",
]

export default story({
  title: "Live activity line",
  section: "Chat",
  description:
    "The one line under a message while Ren works in the compact timeline: an icon for what it does, the step's own words, and the newest thing Ren wrote under it. Its text comes from the turn's running step (Activity.current), or the chat's starting and asking states.",
  source: ["packages/app/src/features/session/live-activity.tsx"],
  dropped:
    "Data and Account: both parts take text as props. The crossfade between two narration lines and the 300ms hold are motion, not states.",
  width: 640,
  controls: {
    kind: control.select(
      "What Ren does",
      [
        { value: "thinking", label: "Thinking" },
        { value: "starting", label: "Starting the computer" },
        { value: "waiting", label: "Waiting for an answer (no shimmer)" },
        { value: "command", label: "Command" },
        { value: "file", label: "Reading a file" },
        { value: "edit", label: "Editing" },
        { value: "search", label: "Searching files" },
        { value: "web", label: "Web" },
        { value: "agent", label: "Subagent" },
        { value: "ren", label: "Ren tool" },
        { value: "tool", label: "Other tool" },
        { value: "app", label: "An app's tool (app icon)" },
      ],
      "command",
    ),
    opens: control.boolean("Opens Progress", true, {
      help: "On when the Steps preference is Panel: the line is a button with an arrow on hover.",
    }),
    narration: control.boolean("Narration under it", true),
    line: control.text("Line", "", { help: "Empty: the step's own words for the chosen kind." }),
    said: control.text(
      "Narration",
      "Both files are in place. Running the tests before I add the task identifier.",
      { when: { narration: [true] } },
    ),
  },
  presets: [
    { label: "Long line, narrow", values: { line: text.sentences, said: text.paragraph }, width: 360 },
    { label: "Unbreakable", values: { line: text.unbreakable, said: text.url }, width: 360 },
    { label: "Right-to-left", values: { line: shape.rtl, said: shape.mixed } },
    { label: "Narration before Ren writes", values: { said: "" } },
  ],
  render: (ctx) => {
    const app = ctx.is("kind", "app")
    const kind = kinds.find((each) => ctx.is("kind", each)) ?? "tool"
    const line: LiveLine = {
      text: ctx.text("line") || lines[kind],
      kind,
      ...(app ? { app: github } : {}),
    }
    return (
      <div className="flex flex-col gap-1">
        <LiveActivity line={line} onOpen={ctx.on("opens") ? () => undefined : undefined} />
        {ctx.on("narration") ? <Narration text={ctx.text("said")} /> : null}
      </div>
    )
  },
})
