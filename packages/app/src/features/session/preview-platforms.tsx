import { useState, type KeyboardEvent } from "react"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import { IconBan, IconChevronDown, IconDeviceMobile, IconHelpCircle, IconTool, IconWorld } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { CommandGroup, CommandItem, CommandShortcut } from "@ren/ui/command"
import { Spinner } from "@ren/ui/spinner"
import { cn } from "cn"
import { stateLabels, titleOf, type PreviewPlatforms, type Wish } from "./use-preview-platforms.js"

type Readiness = PreviewPlatform.Readiness

function StateMark(props: { state: PreviewPlatform.State }) {
  switch (props.state) {
    case "checking":
      return <Spinner className="size-3" />
    case "ready":
      return <span aria-hidden className="size-1.5 rounded-full bg-chart-2" />
    case "unsupported":
      return <IconBan aria-hidden className="size-3" />
    case "setupRequired":
      return <IconTool aria-hidden className="size-3 text-chart-3" />
    case "unableToVerify":
      return <IconHelpCircle aria-hidden className="size-3 text-chart-3" />
  }
}

const noteOf = (readiness: Readiness) => {
  if (readiness.state === "setupRequired") {
    const [first, ...others] = readiness.missing
    if (first) return others.length > 0 ? `${readiness.missing.length} things are missing` : `${first.name} is missing`
  }
  if (readiness.state !== "setupRequired" && readiness.state !== "unableToVerify") return null
  return readiness.detail?.replace(/\.$/u, "") ?? null
}

// oxlint-disable-next-line ren/no-comments -- The list runs its selected row on Enter, also when a button in it has the focus.
const keepKey = (event: KeyboardEvent) => event.stopPropagation()

function PlatformAction(props: { readiness: Readiness; platforms: PreviewPlatforms; onShow: () => void }) {
  const { platforms, readiness } = props
  if (readiness.state !== "setupRequired" && readiness.state !== "unableToVerify") return null
  const action =
    readiness.state === "setupRequired"
      ? { label: "Set up", run: props.onShow }
      : { label: "Check again", run: platforms.checkAgain }
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={`${action.label}: ${PreviewPlatform.labels[readiness.platform]}`}
      disabled={platforms.isBusy}
      className="mr-2"
      onKeyDown={keepKey}
      onClick={action.run}
    >
      {action.label}
    </Button>
  )
}

function PlatformRow(props: {
  readiness: Readiness
  label: string
  platforms: PreviewPlatforms
  className: string
  onShow: (readiness: Readiness) => void
}) {
  const { platforms, readiness } = props
  const show = () => props.onShow(readiness)
  const [isExplained, setIsExplained] = useState(false)
  const isUnsupported = readiness.state === "unsupported"
  const note = noteOf(readiness)
  const Icon = readiness.platform === "web" ? IconWorld : IconDeviceMobile
  return (
    <>
      <div className="flex items-center">
        <CommandItem // ast-grep-ignore: require-item-group -- PlatformSection renders the rows inside a CommandGroup
          value={`platform:${readiness.platform}`}
          disabled={readiness.state === "checking" || platforms.isBusy}
          onSelect={isUnsupported ? () => setIsExplained(!isExplained) : show}
          aria-expanded={isUnsupported ? isExplained : undefined}
          className={cn(props.className, "min-w-0 flex-1 data-[disabled=true]:opacity-100", note !== null && "h-12")}
        >
          <Icon />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{props.label}</span>
            {note ? (
              <span title={readiness.detail ?? undefined} className="truncate text-xs text-muted-foreground">
                {note}
              </span>
            ) : null}
          </span>
          <CommandShortcut className="flex shrink-0 items-center gap-1.5 tracking-normal group-data-selected/command-item:text-muted-foreground">
            <StateMark state={readiness.state} />
            {stateLabels[readiness.state]}
            {isUnsupported ? (
              <IconChevronDown
                className={cn(
                  "transition-transform duration-150 ease-out motion-reduce:transition-none",
                  !isExplained && "-rotate-90",
                )}
              />
            ) : null}
          </CommandShortcut>
        </CommandItem>
        <PlatformAction readiness={readiness} platforms={platforms} onShow={show} />
      </div>
      {isUnsupported && isExplained ? (
        <div className="flex flex-col items-start gap-2 pt-1 pr-2 pb-2 pl-8 text-xs text-muted-foreground">
          {readiness.detail}
          <Button variant="secondary" size="sm" disabled={platforms.isBusy} onKeyDown={keepKey} onClick={show}>
            Ask for another device
          </Button>
        </div>
      ) : null}
    </>
  )
}

export function PlatformSection(props: {
  platforms: PreviewPlatforms
  shown: ReadonlyArray<Readiness>
  wish: Wish
  rowClass: string
  onPlatform: (platform: PreviewPlatform.Name) => void
}) {
  if (props.shown.length === 0) return null
  const show = (readiness: Readiness) => {
    props.platforms.show(readiness, props.wish)
    props.onPlatform(readiness.platform)
  }
  return (
    <CommandGroup heading={titleOf(props.platforms)} className="p-0 pb-4">
      {props.shown.map((readiness) => (
        <PlatformRow
          key={readiness.platform}
          readiness={readiness}
          label={props.wish.labels[readiness.platform]}
          platforms={props.platforms}
          className={props.rowClass}
          onShow={show}
        />
      ))}
    </CommandGroup>
  )
}
