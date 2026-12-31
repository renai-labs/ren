import { expect, test } from "bun:test"
import { FinalCheck } from "../lib/final-check.js"
import { ModelProvider } from "../lib/provider/model.js"

test("a shell interruption is allowed only for the command hit by that fault", () => {
  const failure = (command: string, message: string) => [
    {
      id: "assistant",
      type: "assistant",
      content: [{ type: "tool", name: "shell", state: { status: "error", input: { command }, error: { message } } }],
    },
  ]
  const expected = { interrupted: { marker: "first", error: /Tool execution interrupted: shell/u } }
  const interrupted = "Tool execution interrupted: shell"
  FinalCheck.checkCommand(failure("first", interrupted), "first", 1, expected)
  expect(() => FinalCheck.checkCommand(failure("second", interrupted), "second", 0, expected)).toThrow()
  expect(() => FinalCheck.checkCommand(failure("first", "Authentication required"), "first", 0, expected)).toThrow()
})

test("a second terminal event cannot hide a failed turn", () => {
  expect(() =>
    FinalCheck.outcomes([
      { id: "first", type: "user" },
      { id: "lost", type: "idle", outcome: "interrupted" },
      { id: "late", type: "idle", outcome: "succeeded" },
    ]),
  ).toThrow("ended twice")
})

test("a turn succeeds only with its whole last answer, once, after its last tool", () => {
  const text = (value: string) => ({ id: `text-${value}`, type: "assistant", content: [{ type: "text", text: value }] })
  const shell = { id: "tool", type: "assistant", content: [{ type: "tool", name: "shell", state: {} }] }
  const outcomeOf = (...answers: ReadonlyArray<ReturnType<typeof text> | typeof shell>) =>
    FinalCheck.outcomes(
      [{ id: "asked", type: "user" }, ...answers, { id: "end", type: "idle", outcome: "succeeded" }],
      new Map([["asked", "one two"]]),
    ).at(0)
  expect(outcomeOf(text("one two"))).toBe("succeeded")
  expect(outcomeOf(text("I look first"), shell, text("one two"))).toBe("succeeded")
  expect(outcomeOf(text("one "), text("one two"))).toBe("succeeded")
  expect(outcomeOf(text("one "))).toBe("another answer")
  expect(outcomeOf(text("one two"), text("one two"))).toBe("answered 2 times")
  expect(outcomeOf(text("one two"), shell)).toBe("no answer")
  expect(outcomeOf(text("one two"), shell, text("one two"))).toBe("answered 2 times")
})

test("a repeated request cannot advance past a shell step without the tool result", async () => {
  const model = await ModelProvider.start()
  try {
    const turn = model.script([ModelProvider.tool("shell", { command: "echo once" }), ModelProvider.text("answered")], {
      waitForTools: true,
    })
    const ask = async (results: string[]) =>
      (
        await fetch(`${model.url}/chat/completions`, {
          method: "POST",
          body: JSON.stringify({
            model: "stub",
            messages: [
              { role: "user", content: turn.marker },
              ...results.map((content) => ({ role: "tool", content })),
            ],
          }),
        })
      ).text()
    expect(await ask([])).toContain("tool_calls")
    expect(await ask([])).toContain("tool_calls")
    expect(await ask(["once"])).toContain("answered")
  } finally {
    await model.stop()
  }
})
