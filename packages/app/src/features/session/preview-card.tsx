import { use, useState } from "react"
import type { PreviewShow } from "@ren/chat"
import type { Preview } from "@ren/schema/preview"
import type { Session } from "@ren/schema/session"
import { Button } from "@ren/ui/button"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@ren/ui/item"
import { Spinner } from "@ren/ui/spinner"
import { ComputerName } from "./computer-name.js"
import { OpenPanel } from "./open-panel.js"
import { PreviewDisplay } from "./preview-display.js"
import { PreviewIcon, PreviewState } from "./preview-state.js"
import { usePreviewActions, usePreviews } from "./use-previews.js"

type Shown = PreviewShow.Reference & { readonly state?: Preview.State; readonly detail?: string | null }

function OpenButton(props: { preview: Shown; label: "Open" | "View details"; onOpen: (() => void) | undefined }) {
  if (!props.onOpen) return null
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={props.label === "Open" ? `Open ${props.preview.name}` : `View details of ${props.preview.name}`}
      onClick={props.onOpen}
    >
      {props.label}
    </Button>
  )
}

function RepairButton(props: { label: string; busy: boolean; onClick: () => void }) {
  return (
    <Button variant="secondary" size="sm" disabled={props.busy} onClick={props.onClick}>
      {props.busy ? <Spinner data-icon="inline-start" /> : null}
      {props.label}
    </Button>
  )
}

function CardActions(props: { root: Session.ID; preview: Shown }) {
  const preview = props.preview
  const openPanel = use(OpenPanel)
  const actions = usePreviewActions(props.root)
  const open = openPanel && (() => openPanel({ kind: "preview", previewID: preview.id, name: preview.name }))
  if (preview.state === "live") return <OpenButton preview={preview} label="Open" onOpen={open} />
  if (preview.state === "offline") return <OpenButton preview={preview} label="View details" onOpen={open} />
  if (preview.state === "sleeping")
    return <RepairButton label="Resume" busy={actions.isBusy} onClick={() => actions.checkAgain(preview, open)} />
  if (preview.state === "stopped")
    return <RepairButton label="Restart" busy={actions.isBusy} onClick={() => actions.restart(preview)} />
  if (preview.state !== "failed") return null
  return (
    <>
      <Button variant="ghost" size="sm" disabled={actions.isBusy} onClick={() => actions.checkAgain(preview)}>
        Try again
      </Button>
      <RepairButton label="Ask Ren to recover" busy={actions.isBusy} onClick={() => actions.recover(preview)} />
    </>
  )
}

function PreviewCard(props: { root: Session.ID; preview: Shown }) {
  const preview = props.preview
  const computer = use(ComputerName)
  return (
    <Item
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Item renders a div inside the group's list
      role="listitem"
      variant="outline"
      aria-label={preview.name}
      className="bg-card"
    >
      <ItemMedia
        variant="icon"
        className="group-has-[[data-slot=item-description]]/item:translate-y-0 group-has-[[data-slot=item-description]]/item:self-center"
      >
        <PreviewIcon preview={preview} />
      </ItemMedia>
      <ItemContent className="min-w-0 basis-28 gap-0">
        <ItemTitle>{preview.name}</ItemTitle>
        <ItemDescription className="text-xs">{PreviewDisplay.summary(preview, computer)}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <output className="empty:hidden">{preview.state ? <PreviewState state={preview.state} /> : null}</output>
        <CardActions root={props.root} preview={preview} />
      </ItemActions>
    </Item>
  )
}

export function PreviewCards(props: { root: Session.ID; previews: ReadonlyArray<PreviewShow.Reference> }) {
  const [isSeen, setIsSeen] = useState(false)
  const read = usePreviews(props.root, { isSeen })
  const current = new Map(read.previews.map((preview) => [preview.id, preview]))
  const watch = (node: HTMLElement | null) => {
    if (!node) return
    const observer = new IntersectionObserver((entries) => setIsSeen(entries.at(-1)?.isIntersecting === true))
    observer.observe(node)
    return () => observer.disconnect()
  }
  return (
    <ItemGroup ref={watch} className="gap-2">
      {props.previews.map((reference) => (
        <PreviewCard
          key={reference.id}
          root={props.root}
          preview={current.get(reference.id) ?? (read.isLoaded ? { ...reference, state: "stopped" } : reference)}
        />
      ))}
    </ItemGroup>
  )
}
