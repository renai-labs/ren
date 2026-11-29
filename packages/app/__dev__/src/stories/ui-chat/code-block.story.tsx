import { IconAlertTriangle, IconTerminal2 } from "@tabler/icons-react"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockFooter,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
  useHighlightedCode,
} from "@ren/ui/code-block"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const samples = {
  typescript: `export function slugify(title: string, taskId?: string, maxLength = 40): string {
  const id = taskId ? clean(taskId) : ""
  const room = id ? maxLength - id.length - 1 : maxLength
  return [id, clean(title).slice(0, room).replace(/-+$/g, "")].filter(Boolean).join("-")
}
`,
  python: `def verify(secret: bytes, body: bytes, signature: str) -> bool:
    expected = hmac.new(secret, body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(f"sha256={expected}", signature)
`,
  bash: `bun install
bun run --filter @ren/app dev -- --port 5173
curl -s http://localhost:4000/health | jq .status
`,
  json: `{
  "event": "delivery.failed",
  "attempt": 3,
  "status": 502,
  "retryAt": "2026-05-12T09:41:30Z"
}
`,
  text: `error: build failed with 2 errors
src/index.ts:12:3: ERROR: Could not resolve "@ren/missing"
src/index.ts:40:1: ERROR: Unexpected "}"
`,
} as const

type Language = keyof typeof samples

const filler = (index: number) => `  check(${index + 1}, "retry delivery ${index + 1} after a 5xx from the receiver")`

function codeOf(ctx: Ctx) {
  const typed = ctx.text("code")
  const base = typed || samples[ctx.get<Language>("language")]
  const lines = base.replace(/\n$/u, "").split("\n")
  const extra = Array.from({ length: ctx.number("count") }, (_unused, index) => filler(index))
  return `${[...lines, ...extra].join("\n")}\n`
}

const variantOf = (marks: string, index: number) =>
  marks === "diff"
    ? index % 5 === 1
      ? "removed"
      : index % 5 === 2
        ? "added"
        : "default"
    : marks === "highlight" && (index === 1 || index === 2)
      ? "highlighted"
      : "default"

function Block(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const code = codeOf(ctx)
  const language = ctx.get<Language>("language")
  const highlighted = useHighlightedCode(code, ctx.on("highlight") ? language : "")
  const marks = ctx.get("marks")
  const copy = ctx.get("copy")
  return (
    <CodeBlock
      dir="ltr"
      variant={ctx.get<"default" | "destructive">("variant")}
      size={ctx.get<"default" | "sm">("size")}
      data-language={language}
    >
      {ctx.on("header") ? (
        <CodeBlockHeader>
          <CodeBlockTitle>
            {ctx.is("variant", "destructive") ? <IconAlertTriangle /> : ctx.is("language", "bash") ? <IconTerminal2 /> : null}
            {ctx.text("title")}
          </CodeBlockTitle>
          {copy === "none" ? null : (
            <CodeBlockActions>
              <CodeBlockCopyButton value={code} disabled={copy === "streaming"} />
            </CodeBlockActions>
          )}
        </CodeBlockHeader>
      ) : copy === "none" ? null : (
        <CodeBlockActions>
          <CodeBlockCopyButton value={code} disabled={copy === "streaming"} />
        </CodeBlockActions>
      )}
      <CodeBlockContent
        wrap={ctx.on("wrap")}
        lineNumbers={ctx.on("numbers")}
        startLine={ctx.number("start")}
        className={ctx.on("capped") ? "max-h-96" : undefined}
      >
        {highlighted.map((line, index) => (
          <CodeBlockLine key={index} variant={variantOf(marks, index)}>
            {line}
          </CodeBlockLine>
        ))}
      </CodeBlockContent>
      {ctx.on("footer") ? (
        <CodeBlockFooter className="text-xs">
          <span>Exited with code {ctx.is("variant", "destructive") ? 1 : 0}</span>
          <span className="ms-auto tabular-nums">{highlighted.length} lines</span>
        </CodeBlockFooter>
      ) : null}
    </CodeBlock>
  )
}

export default story({
  title: "Code block",
  section: "Files and code",
  description:
    "Code in a box: a fenced block in Ren's reply (language title and copy button, highlighted), a tool's input and output in a step, a pasted block, a webhook payload, a build error. The code is whatever the caller passes; highlighting loads per language.",
  source: ["packages/ui/src/components/code-block.tsx"],
  dropped:
    "Data and Account (the caller passes the code). The Copied state stubs the clipboard for the one click, because the stage's window is rarely focused.",
  width: 720,
  controls: {
    variant: control.select("Variant", ["default", "destructive"], "default"),
    size: control.select("Size", ["default", "sm"], "default"),
    language: control.select("Language", ["typescript", "python", "bash", "json", "text"], "typescript"),
    highlight: control.boolean("Highlighted (useHighlightedCode)", true, {
      help: "Off, or a language the highlighter does not know: plain lines.",
    }),
    header: control.boolean("Header: title and copy (CodeBlockHeader)", true, {
      help: "Off: the copy button floats over the top right corner and shows on hover or focus.",
    }),
    footer: control.boolean("Footer (CodeBlockFooter)", false, { help: "No caller in the app has one today." }),
    copy: control.state(
      [
        { value: "idle", label: "Copy button" },
        { value: "copied", label: "Copied (check icon for 2s)" },
        { value: "streaming", label: "Still streaming (copy disabled)" },
        { value: "none", label: "No copy button" },
      ],
      "idle",
      { label: "Copy" },
    ),
    numbers: control.boolean("Line numbers", false),
    start: control.number("First line number", 1, { min: 1, presets: [1, 42, 9999], when: { numbers: [true] } }),
    wrap: control.boolean("Wrap long lines", false),
    capped: control.boolean("Capped height (max-h-96, as in a reply)", true),
    marks: control.select(
      "Line marks (CodeBlockLine)",
      [
        { value: "none", label: "None" },
        { value: "diff", label: "Added and removed" },
        { value: "highlight", label: "Highlighted lines" },
      ],
      "none",
    ),
    count: control.quantity("Extra lines", 0, [0, 12, 60, 400]),
    title: control.text("Title", "typescript", { when: { header: [true] } }),
    code: control.text("Code", "", { multiline: true, help: "Empty: the language's sample." }),
  },
  presets: [
    { label: "Build error dialog", values: { variant: "destructive", size: "sm", header: false, copy: "none", language: "text", wrap: true, highlight: false } },
    { label: "Terminal output", values: { language: "bash", title: "bash", footer: true } },
    { label: "Diff lines, numbered", values: { marks: "diff", numbers: true, count: 7 } },
    { label: "400 lines, capped", values: { count: 400, numbers: true } },
    { label: "400 lines, not capped", values: { count: 400, capped: false } },
    {
      label: "Unbreakable line, narrow",
      values: { code: text.url, highlight: false },
      width: 320,
      note: "The line scrolls sideways inside the block, with faded edges.",
    },
    { label: "Unbreakable line, wrapped", values: { code: text.unbreakable, wrap: true }, width: 320 },
    { label: "Long title", values: { title: text.sentences }, width: 360 },
    { label: "Right-to-left code", values: { code: shape.rtl, highlight: false } },
    { label: "Numbers from 9999", values: { numbers: true, start: 9999, count: 7 } },
    { label: "One line", values: { code: "bun install", language: "bash", title: "bash" } },
  ],
  render: (ctx) => <Block ctx={ctx} />,
  play: async (ctx, play) => {
    if (!ctx.is("copy", "copied")) return
    const clipboard = navigator.clipboard
    Object.defineProperty(clipboard, "writeText", { configurable: true, value: () => Promise.resolve() })
    await play.click("[data-slot=code-block-copy-button]")
    Reflect.deleteProperty(clipboard, "writeText")
  },
})
