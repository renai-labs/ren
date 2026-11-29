import { TranscriptBlocks, type TimelineDetail } from "@ren/chat"
import { SessionMessage } from "@ren/schema/session/message"
import { at, project, reasoning, recordedAt, screenshotUrl, text, tool } from "./chat.js"

export const quietChat = {
  "POST /sessions/:id/chat": { status: "stopped" },
  "GET /sessions/:id/messages": { items: [], cursor: {} },
} as const

export function stepsOf(
  messages: ReadonlyArray<SessionMessage.Info>,
  options: { readonly busy: boolean; readonly detail: TimelineDetail.Detail },
) {
  const projected = project(messages, options)
  const byId = new Map(messages.map((message) => [message.id, message]))
  const blocks = TranscriptBlocks.groupTurns(TranscriptBlocks.blocksOf(projected.rows, byId), {
    live: (turn) => options.busy && turn === projected.activeMessageID,
    fold: true,
    narration: false,
  })
  const found = blocks.find((block) => block.kind === "steps")
  return found?.kind === "steps" ? found : undefined
}

const workspace = "/home/user/workspace/ses_01M8BEHYK7K898QET03YXT23GB"

const passing = [
  "bun test v1.4.5 (a7733435c)",
  "",
  " 7 pass",
  " 0 fail",
  " 12 expect() calls",
  "Ran 7 tests across 1 file. [7.00ms]",
].join("\n")

const failing = [
  "bun test v1.4.5 (a7733435c)",
  "",
  "slugify.test.ts:",
  "✓ lowercases and hyphenates [0.31ms]",
  "✓ strips punctuation [0.05ms]",
  "✗ keeps the task id when the title is long [0.42ms]",
  "",
  "error: expect(received).toHaveLength(expected)",
  "Expected length: 40",
  "Received length: 47",
  "",
  "      at <anonymous> (slugify.test.ts:31:36)",
  "",
  " 6 pass",
  " 1 fail",
  "Ran 7 tests across 1 file. [9.00ms]",
].join("\n")

const patch = [
  "Index: slugify.ts",
  "===================================================================",
  "--- slugify.ts",
  "+++ slugify.ts",
  "@@ -1,8 +1,13 @@",
  "-export function slugify(title: string, maxLength = 40): string {",
  "-  return title",
  "+function clean(text: string): string {",
  "+  return text",
  '     .normalize("NFKD")',
  "     .toLowerCase()",
  '     .replace(/[^a-z0-9]+/g, "-")',
  '     .replace(/^-+|-+$/g, "")',
  "-    .slice(0, maxLength)",
  "+}",
  "+",
  "+export function slugify(title: string, taskId?: string, maxLength = 40): string {",
  '+  const id = taskId ? clean(taskId) : ""',
  "+  const room = id ? maxLength - id.length - 1 : maxLength",
  '+  return [id, clean(title).slice(0, room)].filter(Boolean).join("-")',
  " }",
  "",
].join("\n")

const readme = [
  "# slugify",
  "",
  "Turns a task title into a git branch name.",
  "",
  '    slugify("Fix login", "ENG-12")',
  "",
].join("\n")

export const kinds = [
  "reasoning",
  "read",
  "grep",
  "glob-failed",
  "webfetch",
  "websearch",
  "shell",
  "shell-failed",
  "background-shell",
  "edit",
  "write",
  "subagent",
  "subagent-failed",
  "skill",
  "ren",
  "image",
  "app-tool",
  "text",
] as const

export type StepKind = (typeof kinds)[number]

export const kindLabels: Readonly<Record<StepKind, string>> = {
  reasoning: "Thinking",
  read: "Read a file",
  grep: "Search with matches",
  "glob-failed": "Search that failed",
  webfetch: "Fetch a page",
  websearch: "Web search",
  shell: "Command",
  "shell-failed": "Command that exited 1",
  "background-shell": "Command moved to the background",
  edit: "Edit (diff)",
  write: "Write a new file (diff)",
  subagent: "Subagent",
  "subagent-failed": "Subagent that failed",
  skill: "Skill",
  ren: "Ren tool",
  image: "Read an image",
  "app-tool": "An app's tool (GitHub)",
  text: "Text between steps",
}

const names: Readonly<Record<StepKind, string>> = {
  reasoning: "reasoning",
  read: "read",
  grep: "grep",
  "glob-failed": "glob",
  webfetch: "webfetch",
  websearch: "websearch",
  shell: "shell",
  "shell-failed": "shell",
  "background-shell": "shell",
  edit: "edit",
  write: "write",
  subagent: "task",
  "subagent-failed": "task",
  skill: "skill",
  ren: "execute",
  image: "read",
  "app-tool": "github_create_pull_request",
  text: "text",
}

type Json = SessionMessage.ToolRunning["input"]

export function stepContent(
  kind: StepKind,
  index: number,
  options: { readonly running: boolean; readonly command?: string | undefined; readonly output?: string | undefined },
): SessionMessage.Content {
  const id = `call_${kind}_${index}`
  const time = recordedAt - 120000 + index * 4000
  const run = (input: Json, output: string, metadata?: Json) =>
    options.running
      ? tool(id, names[kind], { status: "running", input, ...(metadata ? { metadata } : {}) }, time)
      : tool(id, names[kind], { status: "completed", input, output, ...(metadata ? { metadata } : {}) }, time)
  if (kind === "reasoning")
    return reasoning(
      "The id has to survive truncation, so the limit should apply to the title part only after the id and its hyphen are counted.",
      !options.running,
    )
  if (kind === "text") return text("Both files are in place. Running the tests before I add the task identifier.")
  if (kind === "read")
    return run(
      { filePath: `${workspace}/slugify.ts` },
      "export function slugify(title: string, maxLength = 40): string {",
    )
  if (kind === "grep")
    return run({ pattern: "slugify\\(", path: `${workspace}/src` }, "src/branch.ts:4\nsrc/tasks/start.ts:18", {
      matches: 3,
    })
  if (kind === "glob-failed")
    return tool(
      id,
      "glob",
      {
        status: "error",
        input: { pattern: "**/tone.md", path: "/home/user/workspace" },
        error: "Error: glob failed: ENOENT: no such file or directory, scandir '/home/user/workspace/memory'",
      },
      time,
    )
  if (kind === "webfetch")
    return run(
      { url: "https://bun.sh/docs/cli/test" },
      "# bun test\n\nBun ships with a fast, built-in, Jest-compatible test runner.",
    )
  if (kind === "websearch")
    return run(
      { query: "bun test toHaveLength" },
      "1. https://bun.sh/docs/test/writing\n2. https://jestjs.io/docs/expect#tohavelengthnumber",
      { provider: "tinyfish" },
    )
  if (kind === "shell")
    return run(
      { command: options.command ?? "bun test 2>&1", description: "Running bun tests" },
      options.output ?? passing,
      {
        status: "exited",
        exit: 0,
      },
    )
  if (kind === "shell-failed")
    return options.running
      ? run({ command: "bun test 2>&1" }, "")
      : tool(
          id,
          "shell",
          {
            status: "completed",
            input: { command: "bun test 2>&1" },
            output: failing,
            metadata: { status: "exited", exit: 1 },
          },
          time,
        )
  if (kind === "background-shell")
    return options.running
      ? run({ command: "bun run dev --port 4321" }, "", {
          shellID: "sh_01M8BEJ0DEVSERVER00000009",
          status: "running",
          output: "  VITE v7.1.2  ready in 412 ms",
        })
      : run({ command: "bun run dev --port 4321" }, "Started in the background.", {
          shellID: "sh_01M8BEJ0DEVSERVER00000009",
          status: "running",
        })
  if (kind === "edit")
    return options.running
      ? run(
          { path: `${workspace}/slugify.ts`, oldString: "export function slugify(", newString: "function clean(" },
          "",
        )
      : tool(
          id,
          "edit",
          {
            status: "completed",
            input: {
              path: `${workspace}/slugify.ts`,
              oldString: "export function slugify(",
              newString: "function clean(",
            },
            output: "Edit applied.",
            metadata: { files: [{ file: "slugify.ts", patch, additions: 9, deletions: 4, status: "modified" }] },
          },
          time,
        )
  if (kind === "write") return run({ path: `${workspace}/README.md`, content: readme }, "Wrote README.md")
  if (kind === "subagent")
    return run(
      { description: "Review the slugify change", subagent_type: "reviewer", prompt: "Review the diff." },
      "No blocking issues. One nit: name the 40 in a constant.",
      { sessionID: "ses_01M8BEHZ00000000000REVIEW01" },
    )
  if (kind === "subagent-failed")
    return options.running
      ? run({ description: "Plan the export fix", subagent_type: "planner" }, "")
      : tool(
          id,
          "task",
          {
            status: "error",
            input: { description: "Plan the export fix", subagent_type: "planner" },
            error: "The subagent stopped: the model returned an empty response.",
          },
          time,
        )
  if (kind === "skill") return run({ name: "bun-testing" }, "Loaded the bun-testing skill.", { name: "bun-testing" })
  if (kind === "ren")
    return run(
      { code: "const agents = await tools.ren.agent_list({ spaceId })\nreturn agents.map((agent) => agent.name)" },
      '["reviewer", "planner"]',
    )
  if (kind === "image") {
    const input = { filePath: `${workspace}/.ren/images/todos.jpg` }
    if (options.running) return run(input, "")
    return {
      type: "tool",
      id,
      name: "read",
      state: {
        status: "completed",
        input,
        content: [
          { type: "text", text: "Image read successfully" },
          { type: "file", uri: screenshotUrl, mime: "image/jpeg", name: "todos.jpg" },
        ],
      },
      time: { created: at(time), ran: at(time + 200), completed: at(time + 900) },
    }
  }
  return run(
    { title: "Stream the CSV export", head: "eng-412-stream-csv-export", base: "main" },
    "Created pull request #1284: https://github.com/example/app/pull/1284",
  )
}

export const shellNotice = (id: string, time: number, failed: boolean): SessionMessage.Synthetic => ({
  id: SessionMessage.ID.make(id),
  type: "synthetic",
  time: { created: at(time) },
  description: "bun run dev --port 4321",
  text: failed
    ? '<shell id="sh_dev">\nerror: Port 4321 is already in use\n</shell>'
    : '<shell id="sh_dev">\n  VITE v7.1.2  ready in 412 ms\n  ➜  Local:   http://localhost:4321/\n</shell>',
  metadata: {
    source: "shell",
    shellID: "sh_01M8BEJ0DEVSERVER00000001",
    exit: failed ? 1 : 0,
    state: failed ? "error" : "completed",
  },
})

export const systemNotice = (id: string, time: number): SessionMessage.System => ({
  id: SessionMessage.ID.make(id),
  type: "system",
  time: { created: at(time) },
  text: "The workspace was restored from a snapshot.",
  description: "Files changed after 09:12 are back to that point.",
})

export const userShell = (id: string, time: number, running: boolean): SessionMessage.Shell => ({
  id: SessionMessage.ID.make(id),
  type: "shell",
  shellID: "sh_01M8BEJ0GITSTATUS000000001",
  command: "git status --short",
  status: running ? "running" : "exited",
  ...(running ? {} : { exit: 0 }),
  ...(running
    ? {}
    : {
        output: { output: " M slugify.ts\n M slugify.test.ts\n?? README.md", cursor: 48, size: 48, truncated: false },
      }),
  time: running ? { created: at(time) } : { created: at(time), completed: at(time + 400) },
})
