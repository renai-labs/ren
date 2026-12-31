import { useRef, useState, type ReactNode } from "react"
import type { WorkspaceTabs } from "@ren/chat"
import type { SessionHandInfo } from "@ren/client"
import { ChatReact } from "@ren/chat/react"
import type { Preview } from "@ren/schema/preview"
import type { PreviewPlatform } from "@ren/schema/preview-platform"
import type { Session } from "@ren/schema/session"
import { IconArrowBackUp, IconChevronDown, IconDots, IconFileDiff, IconSubtask, IconX } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@ren/ui/command"
import { FileIcon } from "@ren/ui/file-icon"
import { Kbd } from "@ren/ui/kbd"
import { Spinner } from "@ren/ui/spinner"
import { FileName } from "@ren/util/file-name"
import { cn } from "cn"
import { PullRequestIcon, pullRequestStateLabel } from "../../components/pull-request-icon.js"
import { useChatLinks } from "../../lib/use-chat-links.js"
import { Keyboard } from "../../platform/keyboard.js"
import { Platform } from "../../platform/platform.js"
import { useWork, type SubagentRun } from "./chat-view.js"
import { PreviewDisplay } from "./preview-display.js"
import { PlatformSection } from "./preview-platforms.js"
import { PreviewIcon, PreviewState } from "./preview-state.js"
import { QuickActions } from "./quick-actions.js"
import {
  anyDevice,
  newDevice,
  textOf,
  titleOf,
  usePreviewPlatforms,
  type PreviewPlatforms,
} from "./use-preview-platforms.js"

interface OpenTab {
  readonly tab: WorkspaceTabs.Tab
  readonly label: string
  readonly place?: string | undefined
  readonly icon: ReactNode
}

interface Entry {
  readonly key: string
  readonly label: string
  readonly icon: ReactNode
  readonly note?: string | undefined
  readonly state?: Preview.State | undefined
  // oxlint-disable-next-line ren/no-comments -- Other names that a search finds it by.
  readonly words?: string | undefined
  readonly run: () => void
}

const shownAtFirst = 5

const fields = "input, textarea, select, [contenteditable]:not([contenteditable='false'])"

const layers = '[role="dialog"], [role="alertdialog"], [role^="menu"], [role="listbox"]'

const hasWords = (text: string, query: string) =>
  query
    .toLowerCase()
    .split(/\s+/u)
    .every((word) => text.toLowerCase().includes(word))

const matches = (entry: Entry, query: string) =>
  hasWords(`${entry.label} ${entry.note ?? ""} ${entry.state ?? ""} ${entry.words ?? ""}`, query)

const rowClass =
  "h-8 cursor-pointer hover:bg-muted data-selected:bg-transparent group-focus-within/new-tab:data-selected:bg-muted"

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

function Row(props: { entry: Entry }) {
  const entry = props.entry
  return (
    // ast-grep-ignore: require-item-group -- Section and the results render rows inside a CommandGroup
    <CommandItem value={entry.key} onSelect={entry.run} className={rowClass}>
      {entry.icon}
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      <CommandShortcut className="flex max-w-1/2 items-center gap-2 tracking-normal group-data-selected/command-item:text-muted-foreground">
        {entry.note ? <span className="truncate">{entry.note}</span> : null}
        {entry.state ? <PreviewState state={entry.state} /> : null}
      </CommandShortcut>
    </CommandItem>
  )
}

function Section(props: { title: string; entries: ReadonlyArray<Entry>; children?: ReactNode }) {
  if (props.entries.length === 0) return null
  return (
    <CommandGroup heading={props.title} className="p-0 pb-4">
      {props.entries.map((entry) => (
        <Row key={entry.key} entry={entry} />
      ))}
      {props.children}
    </CommandGroup>
  )
}

function useInProgress(props: {
  root: Session.ID
  changedFiles: number
  onChanges: () => void
  onOpenChild: (id: Session.ID) => void
}) {
  const platform = Platform.usePlatform()
  const work = useWork(props.root)
  const { links, pulls } = useChatLinks(props.root)
  const noteOf = (run: SubagentRun) => {
    if (run.needsInput) return "Needs you"
    return run.running ? "Running" : "Finished"
  }
  const subagents = work.subagents.map((run) => ({
    isRunning: run.running,
    entry: {
      key: `subagent:${run.key}`,
      label: run.description,
      icon: <IconSubtask />,
      note: noteOf(run),
      run: () => (run.child ? props.onOpenChild(run.child) : undefined),
    } satisfies Entry,
  }))
  const requests = links.pullRequests.map((link): Entry => {
    const pull = pulls.get(link.url)
    return {
      key: `pull:${link.url}`,
      label: pull?.title ?? `Pull request #${link.number}`,
      icon: <PullRequestIcon state={pull?.state} />,
      note: pull?.state ? `#${link.number} ${pullRequestStateLabel(pull.state).toLowerCase()}` : `#${link.number}`,
      run: () => platform.openExternal(link.url),
    }
  })
  const changes: ReadonlyArray<Entry> =
    props.changedFiles > 0
      ? [
          {
            key: "changes",
            label: "Changes",
            icon: <IconFileDiff />,
            note: plural(props.changedFiles, "file"),
            run: props.onChanges,
          },
        ]
      : []
  return {
    now: [...subagents.filter((run) => run.isRunning).map((run) => run.entry), ...requests, ...changes],
    all: [...subagents.map((run) => run.entry), ...requests, ...changes],
  }
}

function SearchField(props: { query: string; onQuery: (query: string) => void }) {
  const field = useRef<HTMLInputElement>(null)
  Keyboard.useKeyCapture((event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest(fields) || target?.closest(layers)) return
    event.preventDefault()
    field.current?.focus()
  })
  return (
    <div className="relative **:data-[slot=command-input-wrapper]:m-0 **:data-[slot=command-input-wrapper]:rounded-lg **:data-[slot=command-input-wrapper]:border **:data-[slot=command-input-wrapper]:bg-card **:data-[slot=command-input-wrapper]:focus-within:border-ring **:data-[slot=input-group]:h-8.5">
      <CommandInput
        ref={field}
        value={props.query}
        onValueChange={props.onQuery}
        placeholder="Search workspace"
        aria-label="Search workspace"
        className="pr-9 max-md:text-base"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          event.preventDefault()
          if (props.query) props.onQuery("")
          else field.current?.blur()
        }}
      />
      {props.query ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Clear search"
          className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground"
          onClick={() => {
            props.onQuery("")
            field.current?.focus()
          }}
        >
          <IconX />
        </Button>
      ) : (
        <Kbd aria-hidden className="absolute top-1/2 right-2 -translate-y-1/2 max-md:hidden">
          /
        </Kbd>
      )}
    </div>
  )
}

function NoResults(props: { query: string; onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center">
      <output className="flex flex-col gap-2">
        <span className="text-sm font-medium break-words">No results for “{props.query}”</span>
        <span className="text-xs text-muted-foreground">
          Search tabs, previews, subagents, pull requests and files.
        </span>
      </output>
      <Button variant="secondary" size="sm" onClick={props.onClear}>
        Clear search
      </Button>
    </div>
  )
}

interface NewTabProps {
  readonly root: Session.ID
  readonly hand: SessionHandInfo | undefined
  readonly previews: ReadonlyArray<Preview.Info>
  readonly openTabs: ReadonlyArray<OpenTab>
  readonly changedFiles: number
  readonly reopenable: boolean
  readonly onQuick: (kind: QuickActions.Kind) => void
  readonly onPreview: (preview: Preview.Info) => void
  readonly onPlatform: (platform: PreviewPlatform.Name) => void
  readonly onFile: (path: string) => void
  readonly onSelect: (id: string) => void
  readonly onReopen: () => void
  readonly onCloseAll: () => void
  readonly onOpenChild: (id: Session.ID) => void
}

function useEntries(props: NewTabProps) {
  const progress = useInProgress({
    root: props.root,
    changedFiles: props.changedFiles,
    onChanges: () => props.onQuick("changes"),
    onOpenChild: props.onOpenChild,
  })
  const previews = props.previews.map((preview): Entry => ({
    key: `preview:${preview.id}`,
    label: preview.name,
    icon: <PreviewIcon preview={preview} />,
    note: preview.kind === "web" ? preview.address : PreviewDisplay.kind(preview),
    state: preview.state,
    words: PreviewDisplay.words(preview.kind),
    run: () => props.onPreview(preview),
  }))
  const tabs = props.openTabs.map((each): Entry => ({
    key: `tab:${each.tab.id}`,
    label: each.label,
    icon: each.icon,
    note: each.place,
    run: () => props.onSelect(each.tab.id),
  }))
  const more: ReadonlyArray<Entry> = [
    ...(props.reopenable
      ? [{ key: "reopen", label: "Reopen closed tab", icon: <IconArrowBackUp />, run: props.onReopen }]
      : []),
    ...(props.openTabs.length > 0
      ? [{ key: "close-all", label: "Close all tabs", icon: <IconX />, run: props.onCloseAll }]
      : []),
  ]
  const quick = QuickActions.all.map((each): Entry => ({
    key: `quick:${each.kind}`,
    label: `Open ${each.label.toLowerCase()}`,
    icon: <each.icon />,
    run: () => props.onQuick(each.kind),
  }))
  return { progress, previews, tabs, more, quick }
}

type Entries = ReturnType<typeof useEntries>

function MoreRows(props: { entries: ReadonlyArray<Entry> }) {
  const [isShown, setIsShown] = useState(false)
  if (props.entries.length === 0) return null
  return (
    <CommandGroup className="p-0">
      <CommandItem value="more" onSelect={() => setIsShown(!isShown)} aria-expanded={isShown} className={rowClass}>
        <IconDots />
        More
        <CommandShortcut>
          <IconChevronDown
            className={cn(
              "transition-transform duration-150 ease-out motion-reduce:transition-none",
              !isShown && "-rotate-90",
            )}
          />
        </CommandShortcut>
      </CommandItem>
      {isShown ? props.entries.map((entry) => <Row key={entry.key} entry={entry} />) : null}
    </CommandGroup>
  )
}

function Launcher(props: {
  entries: Entries
  platforms: PreviewPlatforms | null
  onPlatform: NewTabProps["onPlatform"]
}) {
  const [isAllShown, setIsAllShown] = useState(false)
  const entries = props.entries
  const openNow = [...entries.previews.filter((entry) => entry.state !== "stopped"), ...entries.tabs]
  const hidden = isAllShown ? 0 : Math.max(0, openNow.length - shownAtFirst)
  const rest: Entry = {
    key: "all-open",
    label: `${hidden} more`,
    icon: <IconChevronDown />,
    run: () => setIsAllShown(true),
  }
  return (
    <CommandList className="max-h-none overflow-visible">
      <Section title="In progress" entries={entries.progress.now} />
      <Section title="Open now" entries={openNow.slice(0, openNow.length - hidden)}>
        {hidden > 0 ? <Row entry={rest} /> : null}
      </Section>
      {props.platforms ? (
        <PlatformSection
          platforms={props.platforms}
          shown={props.platforms.platforms}
          wish={anyDevice}
          rowClass={rowClass}
          onPlatform={props.onPlatform}
        />
      ) : null}
      <MoreRows entries={entries.more} />
    </CommandList>
  )
}

function Results(props: {
  root: Session.ID
  query: string
  entries: Entries
  platforms: PreviewPlatforms | null
  onPlatform: NewTabProps["onPlatform"]
  onFile: (path: string) => void
  onClear: () => void
}) {
  const { entries, platforms, query } = props
  const files = ChatReact.useFileMentions(props.root, query)
  const found = {
    open: [...entries.previews, ...entries.tabs].filter((entry) => matches(entry, query)),
    progress: entries.progress.all.filter((entry) => matches(entry, query)),
    actions: [...entries.quick, ...entries.more].filter((entry) => matches(entry, query)),
    platforms: platforms
      ? platforms.platforms.filter((each) => hasWords(`${titleOf(platforms)} ${textOf(each)}`, query))
      : [],
    files: files.items.map((file): Entry => ({
      key: `file:${file.id}`,
      label: FileName.base(file.id),
      icon: <FileIcon name={FileName.base(file.id)} />,
      note: file.id,
      run: () => props.onFile(file.id),
    })),
  }
  const isNothingFound = Object.values(found).every((group) => group.length === 0)
  return (
    <>
      <CommandList className={cn("max-h-none overflow-visible", isNothingFound && "hidden")}>
        <Section title="Tabs and previews" entries={found.open} />
        <Section title="In progress" entries={found.progress} />
        {platforms ? (
          <PlatformSection
            platforms={platforms}
            shown={found.platforms}
            wish={newDevice}
            rowClass={rowClass}
            onPlatform={props.onPlatform}
          />
        ) : null}
        <Section title="Actions" entries={found.actions} />
        <Section title="Files" entries={found.files} />
      </CommandList>
      {isNothingFound && files.searching ? (
        <output className="flex items-center gap-2 px-2 text-sm text-muted-foreground">
          <Spinner />
          Searching files
        </output>
      ) : null}
      {isNothingFound && !files.searching ? <NoResults query={query} onClear={props.onClear} /> : null}
    </>
  )
}

export function NewTab(props: NewTabProps) {
  const [text, setText] = useState("")
  const query = text.trim()
  const entries = useEntries(props)
  const platforms = usePreviewPlatforms(props.root, props.hand)
  return (
    <search className="group/new-tab block min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-[clamp(--spacing(4),8cqh,--spacing(18))] pb-6">
      <Command
        shouldFilter={false}
        label="Search workspace"
        className="mx-auto h-auto max-w-100 gap-4.5 overflow-visible rounded-none bg-transparent p-0"
      >
        <SearchField query={text} onQuery={setText} />
        {query ? null : (
          <div className="grid grid-cols-5 gap-1.5">
            {QuickActions.all.map((each) => (
              <Button
                key={each.kind}
                variant="outline"
                className="h-15 min-w-0 flex-col gap-1.5 bg-card px-0 text-xs text-foreground [&_svg]:text-muted-foreground"
                onClick={() => props.onQuick(each.kind)}
              >
                <each.icon />
                {each.label}
              </Button>
            ))}
          </div>
        )}
        {query ? (
          <Results
            root={props.root}
            query={query}
            entries={entries}
            platforms={platforms}
            onPlatform={props.onPlatform}
            onFile={props.onFile}
            onClear={() => setText("")}
          />
        ) : (
          <Launcher entries={entries} platforms={platforms} onPlatform={props.onPlatform} />
        )}
      </Command>
    </search>
  )
}
