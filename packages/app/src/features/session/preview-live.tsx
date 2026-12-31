import { use, useRef, useState, type ReactNode } from "react"
import type { Protocol } from "@ren/annotations/protocol"
import { Target } from "@ren/annotations/target"
import { Composer, PreviewNotes } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import type { Preview } from "@ren/schema/preview"
import type { PreviewNote } from "@ren/schema/preview-note"
import type { Session } from "@ren/schema/session"
import { IconAlertCircle, IconMessage, IconPin, IconX } from "@tabler/icons-react"
import { Struct } from "effect"
import { Button } from "@ren/ui/button"
import { Popover, PopoverContent } from "@ren/ui/popover"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { Textarea } from "@ren/ui/textarea"
import { Drafts } from "../../lib/drafts.js"
import { errorMessage } from "../../lib/errors.js"
import { useAnnotations } from "../../lib/use-annotations.js"
import { useCopy } from "../../lib/use-copy.js"
import { useElementSize } from "../../lib/use-element-size.js"
import { useScaledFrame } from "../../lib/use-scaled-frame.js"
import { usePageShown } from "../../lib/use-page-shown.js"
import { usePreviewView } from "../../lib/use-preview-view.js"
import { Platform } from "../../platform/platform.js"
import { OpenPanel } from "./open-panel.js"
import { PreviewNotice } from "./preview-notice.js"
import { NotesContext, type NotesInfo } from "./notes-context.js"
import { PreviewToolbar } from "./preview-toolbar.js"
import { PreviewViewport } from "./preview-viewport.js"
import { usePreviewActions, usePreviews } from "./use-previews.js"

function Banner(props: { children: ReactNode; actions: ReactNode }) {
  return (
    <output className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 border-t px-3 py-1 text-xs">
      <IconPin aria-hidden className="size-3.5 shrink-0 text-chart-3" />
      <span className="min-w-0 flex-1">{props.children}</span>
      {props.actions}
    </output>
  )
}

function NotePopover(props: {
  selection: Protocol.Selection
  anchor: () => DOMRect
  container: Element | null
  onParent: () => void
  onSave: (words: string) => void
  onClose: () => void
}) {
  const [words, setWords] = useState("")
  const save = () => {
    if (words.trim()) props.onSave(words.trim())
  }
  return (
    <Popover open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <PopoverContent
        anchor={{
          getBoundingClientRect: props.anchor,
          ...(props.container && { contextElement: props.container }),
        }}
        side="bottom"
        sideOffset={12}
        aria-label="Comment on the element"
        className="w-80 max-w-(--available-width) gap-3 rounded-xl"
      >
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <IconMessage aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{Target.describe(props.selection.target)}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={props.onClose}>
            <IconX />
          </Button>
        </div>
        <Textarea
          value={words}
          aria-label="Note"
          placeholder="e.g. Move this next to the quantity"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the box opens because the person chose an element to comment on
          autoFocus
          className="max-h-40 min-h-16 text-sm"
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation()
              props.onClose()
            }
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              save()
            }
          }}
        />
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto"
            disabled={!props.selection.canSelectParent}
            onClick={props.onParent}
          >
            Select parent
          </Button>
          <Button variant="ghost" size="sm" onClick={props.onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={!words.trim()} onClick={save}>
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

const pinOf = (note: PreviewNote.Info, state: Protocol.Pin["state"], focused: string | undefined): Protocol.Pin => ({
  id: note.id,
  number: note.number,
  target: note.target,
  state,
  isActive: note.id === focused,
})

const issueOf = (resolution: Protocol.Resolution): PreviewNote.Issue | undefined => {
  if (resolution.status === "ambiguous") return { status: "ambiguous" }
  if (resolution.status === "missing") return { status: "missing" }
  if (resolution.status !== "changed") return undefined
  return { status: "changed", ...(resolution.current !== undefined && { current: resolution.current }) }
}

const titleOf = (preview: Pick<Preview.Info, "name">, target: PreviewNote.Target, edit?: PreviewNote.Info["edit"]) =>
  `${preview.name} · ${Target.describe(edit ? { role: target.role, label: "" } : target)}`

function usePreviewNotes(notes: NotesInfo, preview: Preview.Info, mode: Protocol.Mode) {
  const store = notes.store
  const drafted = Drafts.useValue(store, (draft) => draft.quotes)
  const drafts = PreviewNotes.drafts(drafted ?? []).filter((note) => note.previewID === preview.id)
  const draftIds = new Set<string>(drafts.map((note) => note.id))
  const open =
    mode === "comment"
      ? [...notes.submitted.values()]
          .filter((each) => each.status === "open")
          .map((each) => each.quote.note)
          .filter((note) => note.previewID === preview.id && !draftIds.has(note.id))
      : []
  const change = (id: string, next: (quote: Composer.Quote) => Composer.Quote) =>
    store.update((draft) => Composer.withQuoteChanged(draft, id, next))
  const add = (
    target: PreviewNote.Target,
    words: { readonly comment?: string; readonly edit?: PreviewNote.Info["edit"] },
  ) => {
    const id = PreviewNotes.createID()
    store.update((draft) =>
      Composer.withQuote(draft, {
        id,
        text: titleOf(preview, target, words.edit),
        ...(words.comment && { comment: words.comment }),
        note: {
          id,
          number: PreviewNotes.nextNumber(Composer.quotes(draft), notes.submitted),
          previewID: preview.id,
          preview: preview.name,
          target,
          ...(words.edit && { edit: words.edit }),
        },
      }),
    )
    notes.onFocus(id)
  }
  return {
    drafts,
    pins: [
      ...drafts.map((note) => pinOf(note, "draft", notes.focus?.id)),
      ...open.map((note) => pinOf(note, "open", notes.focus?.id)),
    ],
    edits: drafts.flatMap((note) => (note.edit ? [{ id: note.id, target: note.target, ...note.edit }] : [])),
    comment: (target: PreviewNote.Target, comment: string) => add(target, { comment }),
    edit: (edit: Protocol.TextEdit) => {
      const known = edit.id
      if (edit.before === edit.after) {
        if (known) store.update((draft) => Composer.withoutQuote(draft, known))
        return
      }
      const words = { before: edit.before, after: edit.after }
      if (!known) return add(edit.target, { edit: words })
      change(known, (quote) =>
        quote.note ? Struct.assign(quote, { note: Struct.assign(quote.note, { edit: words }) }) : quote,
      )
    },
    reattach: (id: string, target: PreviewNote.Target) => {
      change(id, (quote) =>
        PreviewNotes.withTarget(quote, { text: titleOf(preview, target, quote.note?.edit), target }),
      )
      notes.onReattach(undefined)
      notes.onFocus(id)
    },
    sendWithoutPin: (id: string) => {
      change(id, PreviewNotes.withoutPin)
      notes.onReattach(undefined)
      notes.onChat()
    },
    resolve: (resolution: Protocol.Resolution) => {
      if (resolution.reason) return
      change(resolution.id, (quote) => PreviewNotes.withIssue(quote, issueOf(resolution)))
    },
  }
}

function Banners(props: {
  reattaching: PreviewNote.Info | undefined
  elsewhere: PreviewNote.Info | undefined
  blocked: boolean
  onSendWithoutPin: (id: string) => void
  onCancel: () => void
  onGoTo: (note: PreviewNote.Info) => void
  onDismiss: () => void
}) {
  const { reattaching, elsewhere } = props
  const dismiss = (
    <Button variant="ghost" size="sm" onClick={props.onDismiss}>
      Dismiss
    </Button>
  )
  if (reattaching)
    return (
      <Banner
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => props.onSendWithoutPin(reattaching.id)}>
              Send without pin
            </Button>
            <Button variant="ghost" size="sm" onClick={props.onCancel}>
              Cancel
            </Button>
          </>
        }
      >
        Select the element for note {reattaching.number}, or send it as a plain message.
      </Banner>
    )
  if (elsewhere)
    return (
      <Banner
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                props.onDismiss()
                props.onGoTo(elsewhere)
              }}
            >
              Go to page
            </Button>
            {dismiss}
          </>
        }
      >
        Note {elsewhere.number} is on {elsewhere.target.route}.
      </Banner>
    )
  if (!props.blocked) return null
  return (
    <Banner actions={dismiss}>
      This app doesn’t allow comments on its elements. You can use it, and write to Ren in the chat.
    </Banner>
  )
}

function LiveFrame(props: {
  root: Session.ID
  preview: Preview.Info
  opened: Preview.Opened
  notes: NotesInfo
  visible: boolean
  onPath: (path: string) => void
  onReopen: () => void
}) {
  const { preview, opened, notes } = props
  const platform = Platform.usePlatform()
  const openPanel = use(OpenPanel)
  const copy = useCopy()
  const actions = usePreviewActions(props.root)
  const openTab = ChatReact.useAction(props.root, (session, path: string) =>
    session.openPreview(preview.id, path, { isTab: true }),
  )
  const frame = useRef<HTMLIFrameElement>(null)
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const space = useElementSize(area)
  const [mode, setMode] = useState<Protocol.Mode>("cursor")
  const [viewport, setViewport] = useState(PreviewViewport.responsive)
  const [location, setLocation] = useState<Protocol.Location>({ path: preview.path, title: preview.name })
  const [selection, setSelection] = useState<Protocol.Selection>()
  const [isBlocked, setIsBlocked] = useState(false)
  const [elsewhere, setElsewhere] = useState<PreviewNote.Info>()
  const layout = PreviewViewport.layout(viewport, space)
  useScaledFrame(frame, layout)
  const own = usePreviewNotes(notes, preview, mode)
  const reattaching = own.drafts.find((note) => note.id === notes.reattaching)
  const activeMode = reattaching ? "comment" : mode
  const annotations = useAnnotations(frame, opened.origin, {
    mode: activeMode,
    pins: own.pins,
    edits: own.edits,
    focus: notes.focus,
    onRoute: (next) => {
      setLocation(next)
      setIsBlocked(false)
      setElsewhere(undefined)
      props.onPath(next.path)
    },
    onSelected: (next) => {
      if (!reattaching) return setSelection(next)
      own.reattach(reattaching.id, next.target)
      host.current?.clearSelection()
    },
    onSourceFound: (target) => setSelection((previous) => previous && { ...previous, target }),
    onSelectionMoved: (rect) => {
      if (rect) setSelection((previous) => previous && { ...previous, rect })
    },
    onTextEdited: own.edit,
    onPinPressed: (id) => {
      notes.onFocus(id)
      notes.onChat()
    },
    onResolved: (resolution) => {
      own.resolve(resolution)
      if (resolution.id !== notes.focus?.id) return
      setElsewhere(
        resolution.reason === "route"
          ? (own.drafts.find((note) => note.id === resolution.id) ?? notes.submitted.get(resolution.id)?.quote.note)
          : undefined,
      )
    },
    onEscape: () => {
      if (selection) return closeNote()
      if (reattaching) return notes.onReattach(undefined)
      setMode("cursor")
    },
    onUnavailable: () => setIsBlocked(true),
  })
  const host = annotations.host
  if (!props.visible && (selection || mode !== "cursor")) {
    setSelection(undefined)
    setMode("cursor")
  }
  const closeNote = () => {
    setSelection(undefined)
    host.current?.clearSelection()
  }
  const changeMode = (next: Protocol.Mode) => {
    if (selection) closeNote()
    notes.onReattach(undefined)
    setMode(next)
  }
  const anchor = () => {
    const box = frame.current?.getBoundingClientRect() ?? new DOMRect()
    const rect = selection?.rect
    return rect
      ? new DOMRect(
          box.x + rect.x * layout.scale,
          box.y + rect.y * layout.scale,
          rect.width * layout.scale,
          rect.height * layout.scale,
        )
      : box
  }
  const openInTab = () => {
    const tab = platform.blankTab?.()
    void openTab(location.path).then(
      (next) => (tab ? tab.location.replace(next.url) : platform.openExternal(next.url)),
      (error: unknown) => {
        tab?.close()
        toast.error(`Couldn’t open ${preview.name}`, { description: errorMessage(error) })
      },
    )
  }
  const link = `${platform.appUrl}/sessions/${props.root}?preview=${preview.id}`
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PreviewToolbar
        name={preview.name}
        address={preview.address}
        route={location.path}
        back={location.canGoBack !== false}
        forward={location.canGoForward !== false}
        connected={annotations.isReady}
        mode={activeMode}
        viewport={viewport}
        scale={layout.scale}
        otherViewers={Math.max(0, preview.viewers - 1)}
        onBack={() => host.current?.back()}
        onForward={() => host.current?.forward()}
        onReload={() => (annotations.isReady ? host.current?.reload() : props.onReopen())}
        onGoTo={(path) => host.current?.goTo(path)}
        onMode={changeMode}
        onViewport={setViewport}
        onOpenTab={openInTab}
        onCopyLink={copy && (() => copy(link, "Preview link copied"))}
        onLogs={openPanel && (() => openPanel({ kind: "activity" }))}
        onRestart={() => actions.restart(preview)}
        onStop={() => actions.stop(preview)}
      />
      <Banners
        reattaching={reattaching}
        elsewhere={elsewhere}
        blocked={isBlocked}
        onSendWithoutPin={own.sendWithoutPin}
        onCancel={() => notes.onReattach(undefined)}
        onGoTo={(note) => {
          host.current?.goTo(note.target.route)
          notes.onFocus(note.id)
        }}
        onDismiss={() => {
          setElsewhere(undefined)
          setIsBlocked(false)
        }}
      />
      <div ref={setArea} className="relative min-h-0 flex-1 overflow-auto overscroll-contain bg-muted">
        <div className="relative mx-auto overflow-hidden">
          <iframe
            ref={frame}
            src={opened.url}
            title={location.title || preview.name}
            // oxlint-disable-next-line react/iframe-missing-sandbox -- The app has an origin of its own, so it cannot reach this page; it needs its own cookies and storage to work.
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
            referrerPolicy="no-referrer"
            allow="clipboard-write; fullscreen"
            className="origin-top-left border-0 bg-white"
          />
        </div>
      </div>
      {viewport.width ? (
        <span className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-popover px-2 py-1 text-xs text-muted-foreground tabular-nums shadow-md">
          {PreviewViewport.sizeText(viewport)} · {PreviewViewport.percent(layout.scale)}
        </span>
      ) : null}
      {selection ? (
        <NotePopover
          key={`${selection.target.route}:${Target.describe(selection.target)}`}
          selection={selection}
          anchor={anchor}
          container={area}
          onParent={() => host.current?.selectParent()}
          onSave={(words) => {
            own.comment(selection.target, words)
            closeNote()
          }}
          onClose={closeNote}
        />
      ) : null}
    </div>
  )
}

export function PreviewLive(props: { root: Session.ID; preview: Preview.Info; visible: boolean }) {
  const { preview } = props
  const notes = use(NotesContext)
  const isPageShown = usePageShown()
  const path = useRef<string | undefined>(undefined)
  const { refresh } = usePreviews(props.root)
  const view = usePreviewView(props.root, preview, {
    isVisible: props.visible && isPageShown,
    pathOf: () => path.current,
    onLost: refresh,
  })
  if (view.error !== undefined)
    return (
      <PreviewNotice
        icon={<IconAlertCircle className="text-destructive" />}
        title={`Couldn’t open ${preview.name}`}
        detail={errorMessage(view.error)}
      >
        <Button size="sm" onClick={view.reopen}>
          Try again
        </Button>
      </PreviewNotice>
    )
  if (!view.opened || !notes)
    return <PreviewNotice icon={<Spinner />} title={`Opening ${preview.name}`} detail="Ren is checking your access." />
  return (
    <LiveFrame
      key={view.opened.grantID}
      root={props.root}
      preview={preview}
      opened={view.opened}
      notes={notes}
      visible={props.visible}
      onPath={(next) => {
        path.current = next
      }}
      onReopen={view.reopen}
    />
  )
}
