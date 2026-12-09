import type { Plugin } from "@opencode/plugin/tui"
import type { PanelInput } from "@opencode/plugin/tui/context"
import { type SyntaxStyle, TextAttributes } from "@opentui/core"
import { createResource, createSignal, For, Show } from "solid-js"
import { RenPanels } from "../panels.js"
import type { RenRpc } from "../rpc.js"

type Entry =
  | { readonly type: "work"; readonly work: RenRpc.Work }
  | { readonly type: "tool"; readonly tool: RenRpc.ToolCall }

const marks: Record<RenRpc.ToolCall["status"], string> = {
  streaming: "…",
  running: "…",
  completed: "✓",
  error: "✗",
}

export function Activity(props: {
  readonly context: Plugin.Context
  readonly reader: Parameters<typeof RenPanels.activity>[0]
  readonly panel: PanelInput
  readonly syntax: SyntaxStyle
  readonly background: () => Promise<void>
  readonly show: (shellID: string) => void
}) {
  const theme = props.context.theme
  const [listed, { refetch: refetchWork }] = createResource(
    () => props.panel.sessionID,
    (sessionID) => RenPanels.activity(props.reader, { sessionID }),
  )
  const [called, { refetch: refetchTools }] = createResource(
    () => props.panel.sessionID,
    (sessionID) => RenPanels.tools(props.reader, { sessionID }),
  )
  const refetch = () => Promise.all([refetchWork(), refetchTools()])
  const [index, setIndex] = createSignal(0)
  const [open, setOpen] = createSignal<RenRpc.ToolCall>()
  const works = () => {
    const value = listed()
    return value?.type === "ready" ? value.value.items : []
  }
  const tools = () => {
    const value = called()
    return value?.type === "ready" ? value.value.tools : []
  }
  const entries = (): ReadonlyArray<Entry> => [
    ...works().map((work) => ({ type: "work" as const, work })),
    ...tools().map((tool) => ({ type: "tool" as const, tool })),
  ]
  const selected = () => entries()[Math.min(index(), entries().length - 1)]
  const move = (by: number) => {
    setIndex((at) => Math.max(0, Math.min(entries().length - 1, at + by)))
  }
  const stop = async (entry: Entry | undefined) => {
    if (entry?.type !== "work" || !entry.work.id) return
    const sessionID = props.panel.sessionID
    const work = entry.work
    const stopped =
      work.type === "shell"
        ? await RenPanels.stop(props.reader, { sessionID, shellID: work.id })
        : await RenPanels.stopSubagent(props.reader, { sessionID, childID: work.id })
    if (stopped.type === "failed")
      props.context.ui.toast.show({ title: "Ren", message: stopped.message, variant: "error" })
    void refetch()
  }
  props.context.keymap.layer(() => ({
    commands: [
      { title: "Next", bind: "j", run: () => move(1) },
      { title: "Previous", bind: "k", run: () => move(-1) },
      { title: "Stop", bind: "x", run: () => void stop(selected()) },
      { title: "Background", bind: "b", run: () => void props.background().then(() => refetch()) },
      {
        title: "Open",
        bind: "return",
        run: () => {
          const entry = selected()
          if (entry?.type === "tool") setOpen(entry.tool)
          if (entry?.type === "work" && entry.work.type === "shell" && entry.work.id) props.show(entry.work.id)
        },
      },
      { title: "Back", bind: "h", run: () => setOpen(undefined) },
      { title: "Refresh", bind: "r", run: () => void refetch() },
      { title: "Full screen", bind: "f", run: props.panel.toggleFullscreen },
    ],
  }))
  return (
    <box width="100%" height="100%" flexDirection="column" paddingLeft={1} paddingRight={1}>
      <Show
        when={open()}
        fallback={
          <>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>
              Ren activity · what runs, and the latest tool calls
            </text>
            <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
              j/k move · enter open · x stop · b background · r refresh · f full screen
            </text>
            <Show when={RenPanels.problem(listed()) ?? RenPanels.problem(called())}>
              {(message) => <text fg={theme.text.feedback.error.base}>{message()}</text>}
            </Show>
            <scrollbox flexGrow={1}>
              <Show when={listed()?.type === "ready" && works().length === 0}>
                <text fg={theme.text.muted}>Nothing runs.</text>
              </Show>
              <For each={entries()}>
                {(entry, at) => (
                  <text
                    fg={at() === index() ? theme.text.base : theme.text.muted}
                    attributes={at() === index() ? TextAttributes.BOLD : 0}
                    wrapMode="none"
                  >
                    {at() === index() ? "▸ " : "  "}
                    {entry.type === "work"
                      ? `${entry.work.type === "shell" ? "$ " : "@ "}${entry.work.label || (entry.work.type === "shell" ? "Command" : "Subagent")}`
                      : `${marks[entry.tool.status]} ${entry.tool.name}${entry.tool.title ? ` ${entry.tool.title}` : ""}`}
                    <span style={{ fg: theme.text.muted }}>
                      {entry.type === "work" && entry.work.blocking ? " · the turn waits for it" : ""}
                    </span>
                  </text>
                )}
              </For>
            </scrollbox>
          </>
        }
      >
        {(tool) => (
          <>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>
              {marks[tool().status]} {tool().name} {tool().title}
            </text>
            <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
              h back · f full screen
            </text>
            <scrollbox flexGrow={1} marginTop={1}>
              <Show when={tool().diff}>
                <diff
                  diff={tool().diff}
                  view="unified"
                  syntaxStyle={props.syntax}
                  showLineNumbers
                  width="100%"
                  wrapMode="char"
                  fg={theme.text.base}
                  addedBg={theme.diff.background.added}
                  removedBg={theme.diff.background.removed}
                  contextBg={theme.diff.background.context}
                  addedSignColor={theme.diff.highlight.added}
                  removedSignColor={theme.diff.highlight.removed}
                  lineNumberFg={theme.diff.lineNumber.text}
                  lineNumberBg={theme.diff.background.context}
                  addedLineNumberBg={theme.diff.lineNumber.background.added}
                  removedLineNumberBg={theme.diff.lineNumber.background.removed}
                />
              </Show>
              <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
                Input
              </text>
              <text fg={theme.text.base}>{tool().input}</text>
              <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
                {tool().status === "error" ? "Error" : "Output"}
              </text>
              <text fg={tool().status === "error" ? theme.text.feedback.error.base : theme.text.base}>
                {tool().output || "(none)"}
              </text>
            </scrollbox>
          </>
        )}
      </Show>
    </box>
  )
}
