import { IconChevronRight, IconFileText, IconPencil, IconSearch, IconTerminal2, IconWorld } from "@tabler/icons-react"
import type { ReactNode } from "react"
import { Spinner } from "@ren/ui/spinner"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@ren/ui/trace"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

type Status = "running" | "error" | "pending" | undefined

const steps: ReadonlyArray<{ icon: ReactNode; verb: string; subject: string }> = [
  { icon: <IconFileText />, verb: "Read", subject: "packages/app/src/lib/slugify.ts" },
  { icon: <IconSearch />, verb: "Searched", subject: "slugify( in packages/" },
  { icon: <IconPencil />, verb: "Edited", subject: "packages/app/src/lib/slugify.ts" },
  { icon: <IconTerminal2 />, verb: "Ran", subject: "bun test slugify" },
  { icon: <IconWorld />, verb: "Fetched", subject: "https://docs.github.com/en/webhooks" },
]

const output = `✓ slugify > keeps the task id (2 ms)
✓ slugify > cuts a long title (1 ms)
7 pass, 0 fail`

function Line(props: { ctx: Ctx; status: Status; icon: ReactNode; verb: string; subject: string; first: boolean }) {
  const ctx = props.ctx
  const describe = props.first ? ctx.get("describe") : "subject"
  return (
    <TraceLine status={props.status}>
      <TraceIcon>{props.status === "running" ? <Spinner /> : props.icon}</TraceIcon>
      <TraceTitle className={props.first && !ctx.on("keep") ? undefined : "shrink-0"}>{props.verb}</TraceTitle>
      {describe === "subject" || describe === "both" ? (
        <TraceDescription className="min-w-0 shrink truncate font-mono text-xs">{props.subject}</TraceDescription>
      ) : null}
      {describe === "counts" || describe === "both" ? <TraceDescription>+12 −3</TraceDescription> : null}
      {props.first && ctx.is("form", "button") ? (
        <TraceIcon>
          <IconChevronRight />
        </TraceIcon>
      ) : null}
    </TraceLine>
  )
}

function Step(props: { ctx: Ctx; index: number }) {
  const ctx = props.ctx
  const first = props.index === 0
  const step = steps[props.index % steps.length]!
  const status: Status = first ? (ctx.get("status") === "done" ? undefined : ctx.get<"running" | "error" | "pending">("status")) : undefined
  const line = (
    <Line
      ctx={ctx}
      status={status}
      icon={step.icon}
      verb={first ? ctx.text("verb") : step.verb}
      subject={first ? ctx.text("subject") : step.subject}
      first={first}
    />
  )
  const form = first ? ctx.get("form") : "expandable"
  if (form === "plain") return <Trace>{line}</Trace>
  if (form === "button")
    return (
      <Trace>
        <button type="button" aria-label={`Open ${ctx.text("subject")}`}>
          {line}
        </button>
      </Trace>
    )
  return (
    <Trace>
      <TraceCollapsible key={String(first && ctx.is("state", "open"))} defaultOpen={first && ctx.is("state", "open")}>
        <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="flex flex-col gap-2">
          <pre className="rounded-md border p-2 font-mono text-xs whitespace-pre-wrap">
            {first ? ctx.text("content") : output}
          </pre>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

export default story({
  title: "Trace",
  section: "Chat kit",
  description:
    "One line of Ren's work in a chat: an icon, a verb and a muted subject, optionally a count, and when there is more to see a chevron that opens it below. Steps, the to-do queue and a task's activity draw their lines with it; the text comes from the tool call or the task event.",
  source: ["packages/ui/src/components/trace.tsx"],
  dropped:
    "Data and Account (the caller passes the step). Width, hover and focus are the panel's. A line inside a link (the other clickable form) looks the same as the button form.",
  width: 720,
  controls: {
    form: control.select(
      "Form",
      [
        { value: "expandable", label: "Opens below (TraceCollapsible)" },
        { value: "plain", label: "Plain line" },
        { value: "button", label: "Opens elsewhere (a button, chevron)" },
      ],
      "expandable",
    ),
    status: control.select(
      "Status",
      [
        { value: "done", label: "Done" },
        { value: "running", label: "Running (spinner, shimmering verb)" },
        { value: "error", label: "Failed (red)" },
        { value: "pending", label: "Waiting (faded)" },
      ],
      "done",
    ),
    state: control.state(
      [
        { value: "closed", label: "Closed" },
        { value: "open", label: "Open: the output below" },
      ],
      "closed",
      { when: { form: ["expandable"] } },
    ),
    describe: control.select(
      "Description (TraceDescription)",
      [
        { value: "subject", label: "Subject (mono, truncates)" },
        { value: "counts", label: "Counts (+12 −3)" },
        { value: "both", label: "Subject and counts" },
        { value: "none", label: "None" },
      ],
      "subject",
    ),
    keep: control.boolean("Title keeps its width (as steps do)", true, {
      help: "Off: the title truncates too, as the to-do queue's current item does.",
    }),
    count: control.quantity("Lines", 1, [1, 5, 30]),
    verb: control.text("Verb (TraceTitle)", "Ran"),
    subject: control.text("Subject", "bun test packages/app/src/lib/slugify.test.ts"),
    content: control.text("Output", output, { multiline: true, when: { form: ["expandable"] } }),
  },
  presets: [
    { label: "Running", values: { status: "running" } },
    { label: "Failed, open", values: { status: "error", state: "open", content: "error: Cannot find module '@ren/missing'" } },
    { label: "Edit with counts", values: { verb: "Edited", subject: "packages/app/src/lib/slugify.ts", describe: "both" } },
    { label: "A turn of steps", values: { count: 5 } },
    {
      label: "Long subject, narrow",
      values: { subject: text.url, describe: "both" },
      width: 320,
      note: "The subject truncates; the verb and counts stay whole.",
    },
    {
      label: "Long verb, narrow",
      values: { verb: text.sentences },
      width: 320,
      note: "The verb is shrink-0 in steps: a long one pushes the subject out entirely. Steps' verbs are fixed words, so only a subagent's title can get this long.",
    },
    { label: "Long to-do, narrow (queue)", values: { verb: text.sentences, keep: false, describe: "counts" }, width: 320 },
    { label: "Unbreakable output, open", values: { state: "open", content: text.unbreakable }, width: 320 },
    { label: "Right-to-left", values: { verb: shape.rtl, subject: shape.mixed } },
  ],
  render: (ctx) => (
    <div className="flex flex-col gap-2">
      {Array.from({ length: Math.max(1, ctx.number("count")) }, (_unused, index) => (
        <Step key={index} ctx={ctx} index={index} />
      ))}
    </div>
  ),
})
