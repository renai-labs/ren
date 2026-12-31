import { describe, expect, test } from "bun:test"
import { SessionMessage } from "@ren/schema/session/message"
import { DateTime } from "effect"
import { Projection } from "../src/projection.js"
import { TimelineDetail } from "../src/timeline-detail.js"
import { TranscriptBlocks } from "../src/transcript-blocks.js"

const tool: SessionMessage.Tool = {
  type: "tool",
  id: "tool_read",
  name: "read",
  state: { status: "completed", input: {}, content: [{ type: "text", text: "" }] },
  time: { created: DateTime.makeUnsafe(1) },
}

const steps = (key: string): TranscriptBlocks.Block => ({
  kind: "steps",
  key,
  turn: "msg_user",
  steps: [{ kind: "tool", key: `${key}:tool`, tool }],
})

const answer = (key: string, text: string, streaming = false): TranscriptBlocks.Block => ({
  kind: "answer",
  key,
  turn: "msg_user",
  text,
  streaming,
  runEnded: false,
})

const kinds = (blocks: ReadonlyArray<TranscriptBlocks.Block>) =>
  blocks.map((block) =>
    block.kind === "steps" ? `steps(${block.steps.map((step) => step.kind).join(",")})` : block.kind,
  )

const completedTool = (id: string, input: { name: string; output: unknown; calls?: ReadonlyArray<string> }) =>
  ({
    type: "tool",
    id,
    name: input.name,
    time: { created: DateTime.makeUnsafe(2) },
    state: {
      status: "completed",
      input: {},
      metadata: { toolCalls: (input.calls ?? []).map((call) => ({ tool: call, status: "completed" })) },
      content: [{ type: "text", text: JSON.stringify(input.output) }],
    },
  }) satisfies SessionMessage.Tool

const turn = (number: number, content: ReadonlyArray<SessionMessage.Content>): ReadonlyArray<SessionMessage.Info> => [
  {
    type: "user",
    id: SessionMessage.ID.make(`msg_${number}1`),
    text: "Run the shop",
    time: { created: DateTime.makeUnsafe(number * 10) },
  },
  {
    type: "assistant",
    id: SessionMessage.ID.make(`msg_${number}2`),
    agent: "build",
    model: { id: "model", providerID: "provider" },
    time: { created: DateTime.makeUnsafe(number * 10 + 1), completed: DateTime.makeUnsafe(number * 10 + 2) },
    content,
  },
]

const foldedBlocks = (messages: ReadonlyArray<SessionMessage.Info>) =>
  TranscriptBlocks.groupTurns(
    TranscriptBlocks.blocksOf(
      Projection.project({ messages, busy: false, detail: TimelineDetail.compact }).rows,
      new Map(messages.map((message) => [message.id, message])),
    ),
    { live: () => false, fold: true },
  )

describe("transcript blocks", () => {
  test("a preview that Ren shows gets one card in a turn, and a new card in the next turn", () => {
    const checkout = {
      id: "prv_checkout",
      sessionID: "ses_1",
      kind: "web",
      name: "Checkout",
      address: "localhost:3000",
      path: "/",
      state: "live",
      detail: null,
      runID: null,
      viewers: 0,
      createdAtMs: 1,
      presentedAtMs: 1,
    }
    const admin = { ...checkout, id: "prv_admin", name: "Admin", address: "localhost:3001" }
    const direct = (id: string, preview: unknown) =>
      completedTool(id, { name: "ren_preview_show", output: { preview } })
    const inCode = completedTool("call_code", {
      name: "execute",
      output: { preview: checkout },
      calls: ["ren.preview_show"],
    })
    const cards = foldedBlocks([
      ...turn(1, [
        inCode,
        direct("call_admin", admin),
        { type: "text", text: "Both are running." },
        direct("call_again", checkout),
      ]),
      ...turn(2, [direct("call_later", checkout)]),
      ...turn(3, [
        completedTool("call_other", { name: "execute", output: { preview: checkout }, calls: ["ren.webhook_list"] }),
        direct("call_failed", { error: "No app listens on this port" }),
      ]),
    ]).flatMap((block) => (block.kind === "preview" ? [block.previews.map((preview) => preview.name)] : []))
    expect(cards).toEqual([["Checkout", "Admin"], ["Checkout"]])
  })

  test("webhook setup stays actionable in folded chats and exposes only the webhook and space IDs", () => {
    const hook = { id: "whk_123", spaceId: "spc_team" }
    const blocksFor = (name: string, output: unknown, toolCalls: string[] = [], ...more: unknown[]) => {
      const messages: SessionMessage.Info[] = [
        {
          type: "user",
          id: SessionMessage.ID.make("msg_1"),
          text: "Connect releases",
          time: { created: DateTime.makeUnsafe(1) },
        },
        {
          type: "assistant",
          id: SessionMessage.ID.make("msg_2"),
          agent: "build",
          model: { id: "model", providerID: "provider" },
          time: { created: DateTime.makeUnsafe(2), completed: DateTime.makeUnsafe(3) },
          content: [output, ...more].map((value, index): SessionMessage.Tool => ({
            type: "tool",
            id: `call_${index}`,
            name,
            time: { created: DateTime.makeUnsafe(2) },
            state: {
              status: "completed",
              input: {},
              metadata: { toolCalls: toolCalls.map((call) => ({ tool: call, status: "completed" })) },
              content: [{ type: "text", text: JSON.stringify(value) }],
            },
          })),
        },
      ]
      const rows = Projection.project({ messages, busy: false, detail: TimelineDetail.compact }).rows
      return TranscriptBlocks.groupTurns(TranscriptBlocks.blocksOf(rows, new Map(messages.map((m) => [m.id, m]))), {
        live: () => false,
        fold: true,
      })
    }
    const raw = { ...hook, mode: "listening", url: "https://example.invalid/private", hasSigningSecret: true }
    const created = blocksFor("ren_webhook_create", raw)
    expect(kinds(created)).toContain("webhook")
    expect(JSON.stringify(created)).not.toContain("private")
    const requested = blocksFor("execute", [hook, hook], ["ren.webhook_requestSetup"])
    expect(requested).toContainEqual(expect.objectContaining({ kind: "webhook", requests: [hook] }))
    const other = { id: "whk_456", spaceId: "spc_team" }
    const separate = blocksFor("execute", hook, ["ren.webhook_requestSetup"], [other, hook])
    expect(separate.filter((block) => block.kind === "webhook")).toEqual([
      expect.objectContaining({ requests: [hook, other] }),
    ])
    expect(kinds(blocksFor("execute", hook, ["ren.webhook_list"]))).not.toContain("webhook")
    expect(kinds(blocksFor("ren_webhook_get", raw))).not.toContain("webhook")
    expect(kinds(blocksFor("ren_webhook_create", { error: "forbidden" }))).not.toContain("webhook")
  })

  test("with narration, text followed by a tool call folds into the live turn's steps and the last text stays the answer", () => {
    const blocks = [steps("a"), answer("b", "Reading the config"), steps("c"), answer("d", "Done.")]
    const grouped = TranscriptBlocks.groupTurns(blocks, { live: () => true, fold: true, narration: true })
    expect(kinds(grouped)).toEqual(["steps(tool,text,tool)", "answer"])
  })

  test("a short streaming text stays in the narration line, and becomes the answer once it grows past one line", () => {
    const short = [steps("a"), answer("b", "I'll read the config", true)]
    expect(kinds(TranscriptBlocks.groupTurns(short, { live: () => true, fold: true, narration: true }))).toEqual([
      "steps(tool,text)",
    ])
    const long = [steps("a"), answer("b", "The build fails because the config is missing.\n\nThe fix", true)]
    expect(kinds(TranscriptBlocks.groupTurns(long, { live: () => true, fold: true, narration: true }))).toEqual([
      "steps(tool)",
      "answer",
    ])
  })

  test("the streaming text stays a full answer until a tool call follows it", () => {
    const blocks = [steps("a"), answer("b", "Reading the config file in full. ".repeat(6), true)]
    expect(kinds(TranscriptBlocks.groupTurns(blocks, { live: () => true, fold: true, narration: true }))).toEqual([
      "steps(tool)",
      "answer",
    ])
  })

  test.each([true, false])(
    "an answer whose run ended stays an answer when background work resumes the turn (busy: %p)",
    (busy) => {
      const at = (millis: number) => DateTime.makeUnsafe(millis)
      const id = (value: string) => SessionMessage.ID.make(value)
      const assistant = (key: string, content: ReadonlyArray<SessionMessage.Content>, completed = true) =>
        ({
          id: id(key),
          type: "assistant",
          agent: "build",
          model: { id: "model", providerID: "provider" },
          content,
          time: { created: at(2), ...(completed && { completed: at(3) }) },
        }) satisfies SessionMessage.Assistant
      const messages: ReadonlyArray<SessionMessage.Info> = [
        { id: id("msg_user"), type: "user", text: "prompt", time: { created: at(1) } },
        assistant("msg_a1", [
          { type: "reasoning", text: "Planning." },
          { type: "text", text: "Answer." },
        ]),
        { id: id("msg_done"), type: "idle", outcome: "succeeded", time: { created: at(4) } },
        {
          id: id("msg_background"),
          type: "synthetic",
          text: "done",
          description: "Background work completed",
          time: { created: at(5) },
        },
        assistant("msg_a2", [tool], !busy),
        ...(busy ? [] : [assistant("msg_a3", [{ type: "text", text: "Second answer." }])]),
      ]
      const rows = Projection.project({ messages, busy, detail: TimelineDetail.compact }).rows
      const blocks = TranscriptBlocks.groupTurns(
        TranscriptBlocks.blocksOf(rows, new Map(messages.map((message) => [message.id, message]))),
        { live: () => busy, fold: true, narration: true },
      )

      expect(blocks.flatMap((block) => (block.kind === "answer" ? [block.text] : []))).toEqual([
        "Answer.",
        ...(busy ? [] : ["Second answer."]),
      ])
    },
  )

  test("without narration, a live turn keeps every text as an answer", () => {
    const blocks = [steps("a"), answer("b", "Reading the config"), steps("c"), answer("d", "Done.")]
    expect(kinds(TranscriptBlocks.groupTurns(blocks, { live: () => true, fold: true }))).toEqual([
      "steps(tool,tool)",
      "answer",
      "answer",
    ])
  })
})
