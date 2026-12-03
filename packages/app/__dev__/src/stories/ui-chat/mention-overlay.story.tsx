import { IconAgent, IconGitBranch, IconMessage, IconSubtask } from "@tabler/icons-react"
import { useRef, useState, type ReactNode } from "react"
import { InputGroup, InputGroupTextarea } from "@ren/ui/input-group"
import { MentionOverlay, type MentionMark } from "@ren/ui/mention-overlay"
import { cn } from "cn"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const linear = "https://cdn.useren.ai/mcp-icons/linear.png"
const broken = "data:image/png;base64,AAAA"

interface Kind {
  label: string
  file?: boolean
  app?: boolean
  glyph?: ReactNode
}

const kinds: ReadonlyArray<Kind> = [
  { label: "Linear", app: true },
  { label: "slugify.ts", file: true },
  { label: "reviewer", glyph: <IconAgent /> },
  { label: "ENG-142", glyph: <IconSubtask /> },
  { label: "Weekly growth review report", glyph: <IconMessage /> },
  { label: "renai-labs/ren", glyph: <IconGitBranch /> },
]

const linkPattern = /https?:\/\/[^\s<>"'`]+/gu

function marksOf(ctx: Ctx, value: string): ReadonlyArray<MentionMark> {
  if (ctx.is("marks", "none")) return []
  const icon = ctx.is("logo", "loaded") ? linear : ctx.is("logo", "broken") ? broken : null
  const mentions = kinds
    .filter((kind) => ctx.is("marks", "all") || kind.app)
    .flatMap((kind) =>
      [...value.matchAll(new RegExp(`@${kind.label.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "gu"))].map(
        (found) => ({
          start: found.index,
          end: found.index + found[0].length,
          label: kind.label,
          icon: kind.app ? icon : null,
          color: "var(--link)",
          file: kind.file === true,
          ...(kind.glyph ? { glyph: kind.glyph } : {}),
        }),
      ),
    )
  const links = ctx.is("marks", "all")
    ? [...value.matchAll(linkPattern)].map((found) => ({
        start: found.index,
        end: found.index + found[0].replace(/[.,;:!?)\]}'"]+$/u, "").length,
        label: found[0],
        icon: null,
        color: "var(--link)",
        file: false,
        link: true,
      }))
    : []
  return [...mentions, ...links]
    .filter(
      (mark, index, all) => !all.some((other, at) => at < index && mark.start < other.end && mark.end > other.start),
    )
    .toSorted((left, right) => left.start - right.start)
}

function Composer(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const textarea = useRef<HTMLTextAreaElement>(null)
  const extra = Array.from(
    { length: ctx.number("lines") },
    (_unused, index) => `Step ${index + 1}: check @Linear for duplicates.`,
  )
  const [value, setValue] = useState([ctx.text("draft"), ...extra].join("\n"))
  const marks = marksOf(ctx, value)
  return (
    <div data-slot="composer" className="relative flex flex-col gap-2">
      <InputGroup layout="editor" data-shell="false" className="rounded-xl bg-card shadow-soft dark:bg-card">
        <MentionOverlay textarea={textarea} text={value} marks={marks} labelClassName="bg-card" />
        <InputGroupTextarea
          ref={textarea}
          dir="auto"
          rows={1}
          aria-label="Message"
          placeholder="Ask Ren anything, @ to mention"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className={cn(
            "max-h-60 min-h-16 px-4 pt-4 leading-relaxed",
            marks.length > 0 && "text-transparent caret-foreground selection:text-transparent",
          )}
        />
      </InputGroup>
    </div>
  )
}

export default story({
  title: "Mention overlay",
  section: "Chat kit",
  description:
    "The layer over the composer's text that draws mentions as they are typed: each @app, @file, @agent, @task, @chat or @repository gets its icon in place of the @ and the link colour, and a pasted URL turns link-coloured. The textarea's own text goes transparent under it. The marks come from the composer's suggestions (use-composer-suggestions) and its link finder.",
  source: ["packages/ui/src/components/mention-overlay.tsx"],
  dropped:
    "Data and Account: the marks are computed from the draft. The suggestion menu that inserts a mention is the Prompt input story's.",
  width: 720,
  controls: {
    marks: control.select(
      "Marks",
      [
        {
          value: "all",
          label: "Every kind (app, file, agent, task, chat, repository, link)",
        },
        { value: "apps", label: "Apps only" },
        { value: "none", label: "None (no overlay, plain textarea)" },
      ],
      "all",
    ),
    logo: control.state(
      [
        { value: "loaded", label: "App logo loads" },
        { value: "broken", label: "App logo fails (letter)" },
        { value: "none", label: "App has no logo (letter)" },
      ],
      "loaded",
      { label: "App logo" },
    ),
    state: control.state(
      [
        { value: "top", label: "At the top" },
        { value: "scrolled", label: "Scrolled to the end (overlay follows)" },
      ],
      "top",
    ),
    lines: control.quantity("Extra lines", 0, [0, 3, 30]),
    draft: control.text(
      "Draft",
      "Ask @Linear for the open bugs in @slugify.ts, have @reviewer check @ENG-142 against @Weekly growth review report in @renai-labs/ren, and read https://docs.github.com/en/webhooks first.",
      { multiline: true },
    ),
  },
  presets: [
    { label: "Long draft, scrolled", values: { lines: 30, state: "scrolled" } },
    { label: "One app mention", values: { draft: "@Linear", marks: "apps" } },
    { label: "Broken logo", values: { logo: "broken", marks: "apps", draft: "Ask @Linear what is open." } },
    {
      label: "Unbreakable around a mention, narrow",
      values: { draft: `${text.unbreakable} @Linear ${text.url}` },
      width: 320,
    },
    { label: "Right-to-left with a mention", values: { draft: `${shape.rtl} @Linear ${shape.rtl}` } },
    { label: "Emoji next to a mention", values: { draft: `${shape.emoji} @Linear ${shape.emojiOnly} @slugify.ts` } },
  ],
  render: (ctx) => <Composer key={JSON.stringify(ctx.values)} ctx={ctx} />,
  play: async (ctx, play) => {
    if (!ctx.is("state", "scrolled")) return
    const textarea = await play.find("textarea[aria-label=Message]")
    textarea.scrollTop = textarea.scrollHeight
    textarea.dispatchEvent(new Event("scroll"))
    await play.wait(100)
  },
})
