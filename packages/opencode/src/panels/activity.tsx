import type { Plugin } from "@opencode/plugin/tui"
import type { PanelInput } from "@opencode/plugin/tui/context"
import { type SyntaxStyle, TextAttributes } from "@opentui/core"
import { createResource, createSignal, For, Show } from "solid-js"
import { RenPanels } from "../panels.js"
import type { RenRpc } from "../rpc.js"

type Entry =
  | { readonly type: "queued"; readonly queued: RenRpc.Queued }
  | { readonly type: "work"; readonly work: RenRpc.Work }
  | { readonly type: "tool"; readonly tool: RenRpc.ToolCall }

const marks: Record<RenRpc.ToolCall["status"], string> = {
  streaming: "…",
  running: "…",
  completed: "✓",
  error: "✗",
}

const label = (entry: Entry) => {
  if (entry.type === "queued") return `⧗ ${entry.queued.from}: ${entry.queued.text.replaceAll(/\s+/gu, " ")}`
  if (entry.type === "tool")
    return `${marks[entry.tool.status]} ${entry.tool.name}${entry.tool.title ? ` ${entry.tool.title}` : ""}`
  const fallback = entry.work.type === "shell" ? "Command" : "Subagent"
  return `${entry.work.type === "shell" ? "$ " : "@ "}${entry.work.label || fallback}`
}

const ready = <A,>(loaded: RenPanels.Loaded<A> | undefined) => (loaded?.type === "ready" ? loaded.value : undefined)

const failure = (loaded: RenPanels.Loaded<unknown>) => (loaded.type === "failed" ? loaded.message : "")

const imageRows = 12

const sizeLabel = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

const note = (entry: Entry) => {
  if (entry.type === "queued") return entry.queued.delivery === "queue" ? " · after the turn" : " · at the next step"
  return entry.type === "work" && entry.work.blocking ? " · the turn waits for it" : ""
}

function ToolFiles(props: {
  readonly theme: Plugin.Context["theme"]
  readonly files: ReadonlyArray<RenRpc.ToolFile>
  readonly images: ReadonlyMap<number, RenPanels.Loaded<RenRpc.ToolFileData>> | undefined
}) {
  const theme = props.theme
  return (
    <Show when={props.files.length > 0}>
      <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
        Files
      </text>
      <For each={props.files}>
        {(file) => (
          <>
            <text fg={theme.text.base}>
              {file.name}
              <span style={{ fg: theme.text.muted }}>{` · ${file.mime} · ${sizeLabel(file.size)}`}</span>
            </text>
            <Show when={props.images?.get(file.index)}>
              {(loaded) => (
                <Show
                  when={ready(loaded())?.uri}
                  fallback={<text fg={theme.text.feedback.error.base}>{failure(loaded())}</text>}
                >
                  {(uri) => <image source={uri()} fit="fit" width="100%" height={imageRows} />}
                </Show>
              )}
            </Show>
          </>
        )}
      </For>
    </Show>
  )
}

export function Activity(props: {
  readonly context: Plugin.Context
  readonly reader: Parameters<typeof RenPanels.activity>[0]
  readonly panel: PanelInput
  readonly syntax: SyntaxStyle
  readonly background: () => Promise<void>
  readonly show: (shellID: string) => void
  readonly openFiles: (call: RenRpc.ToolCall) => Promise<void>
}) {
  const theme = props.context.theme
  const [running, { refetch: refetchRunning }] = createResource(
    () => props.panel.sessionID,
    (sessionID) => RenPanels.activity(props.reader, { sessionID }),
  )
  const [calls, { refetch: refetchCalls }] = createResource(
    () => props.panel.sessionID,
    (sessionID) => RenPanels.toolCalls(props.reader, { sessionID }),
  )
  const [queued, { refetch: refetchQueued }] = createResource(
    () => props.panel.sessionID,
    (sessionID) => RenPanels.queued(props.reader, { sessionID }),
  )
  const refetch = () => Promise.all([refetchRunning(), refetchCalls(), refetchQueued()])
  const [index, setIndex] = createSignal(0)
  const [openCall, setOpenCall] = createSignal<RenRpc.ToolCall>()
  const [images] = createResource(openCall, (call) =>
    Promise.all(
      call.files
        .filter((file) => file.mime.startsWith("image/"))
        .map((file) =>
          RenPanels.toolFile(props.reader, { sessionID: props.panel.sessionID, id: call.id, index: file.index }).then(
            (loaded) => [file.index, loaded] as const,
          ),
        ),
    ).then((loaded) => new Map(loaded)),
  )
  const works = () => ready(running())?.items ?? []
  const entries = (): ReadonlyArray<Entry> => [
    ...(ready(queued())?.items ?? []).map((each) => ({ type: "queued" as const, queued: each })),
    ...works().map((work) => ({ type: "work" as const, work })),
    ...(ready(calls())?.calls ?? []).map((tool) => ({ type: "tool" as const, tool })),
  ]
  const selected = () => entries()[Math.min(index(), entries().length - 1)]
  const move = (by: number) => {
    setIndex((at) => Math.max(0, Math.min(entries().length - 1, at + by)))
  }
  const report = (result: RenPanels.Loaded<unknown>) => {
    if (result.type === "failed")
      props.context.ui.toast.show({ title: "Ren", message: result.message, variant: "error" })
    void refetch()
  }
  const sendNow = async (entry: Entry | undefined) => {
    if (entry?.type !== "queued") return
    report(await RenPanels.sendQueued(props.reader, { sessionID: props.panel.sessionID, id: entry.queued.id }))
  }
  const stop = async (entry: Entry | undefined) => {
    const sessionID = props.panel.sessionID
    if (entry?.type === "queued")
      return report(await RenPanels.cancelQueued(props.reader, { sessionID, id: entry.queued.id }))
    if (entry?.type !== "work" || !entry.work.id) return
    report(
      entry.work.type === "shell"
        ? await RenPanels.stop(props.reader, { sessionID, shellID: entry.work.id })
        : await RenPanels.stopSubagent(props.reader, { sessionID, childID: entry.work.id }),
    )
  }
  props.context.keymap.layer(() => ({
    commands: [
      { title: "Next", bind: "j", run: () => move(1) },
      { title: "Previous", bind: "k", run: () => move(-1) },
      { title: "Stop or cancel", bind: "x", run: () => void stop(selected()) },
      { title: "Send now", bind: "s", run: () => void sendNow(selected()) },
      { title: "Background", bind: "b", run: () => void props.background().then(() => refetch()) },
      {
        title: "Open",
        bind: "return",
        run: () => {
          const entry = selected()
          if (entry?.type === "tool") setOpenCall(entry.tool)
          if (entry?.type === "work" && entry.work.type === "shell" && entry.work.id) props.show(entry.work.id)
        },
      },
      { title: "Back", bind: "h", run: () => setOpenCall(undefined) },
      {
        title: "Open the files on this machine",
        bind: "o",
        run: () => {
          const call = openCall()
          if (call && call.files.length > 0) void props.openFiles(call)
        },
      },
      { title: "Refresh", bind: "r", run: () => void refetch() },
      { title: "Full screen", bind: "f", run: props.panel.toggleFullscreen },
    ],
  }))
  return (
    <box width="100%" height="100%" flexDirection="column" paddingLeft={1} paddingRight={1}>
      <Show
        when={openCall()}
        fallback={
          <>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>
              Ren activity · what is queued, what runs, and the latest tool calls
            </text>
            <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
              j/k move · enter open · s send now · x stop or cancel · b background · r refresh · f full screen
            </text>
            <Show when={RenPanels.problem(running()) ?? RenPanels.problem(calls()) ?? RenPanels.problem(queued())}>
              {(message) => <text fg={theme.text.feedback.error.base}>{message()}</text>}
            </Show>
            <scrollbox flexGrow={1}>
              <Show when={running()?.type === "ready" && works().length === 0}>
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
                    {label(entry)}
                    <span style={{ fg: theme.text.muted }}>{note(entry)}</span>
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
              {tool().files.length > 0
                ? "h back · o open the files on this machine · f full screen"
                : "h back · f full screen"}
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
              <ToolFiles theme={theme} files={tool().files} images={images()} />
            </scrollbox>
          </>
        )}
      </Show>
    </box>
  )
}
