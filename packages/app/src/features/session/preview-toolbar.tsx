import { useState } from "react"
import type { Protocol } from "@ren/annotations/protocol"
import {
  IconArrowLeft,
  IconArrowRight,
  IconArrowsMaximize,
  IconDeviceDesktop,
  IconDeviceMobile,
  IconDeviceTablet,
  IconDots,
  IconExternalLink,
  IconLink,
  IconLock,
  IconMessage,
  IconMinus,
  IconPlayerStopFilled,
  IconPlus,
  IconPointer,
  IconRefresh,
  IconSearch,
  IconTerminal2,
  IconTool,
  IconTypography,
  type Icon,
} from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@ren/ui/input-group"
import { ToggleGroup, ToggleGroupItem } from "@ren/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { PreviewViewport } from "./preview-viewport.js"

function IconAction(props: { icon: Icon; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={props.label}
            disabled={props.disabled === true}
            className="text-muted-foreground"
            onClick={props.onClick}
          />
        }
      >
        <props.icon />
      </TooltipTrigger>
      <TooltipContent>{props.label}</TooltipContent>
    </Tooltip>
  )
}

const modes: ReadonlyArray<{ readonly mode: Protocol.Mode; readonly label: string; readonly icon: Icon }> = [
  { mode: "cursor", label: "Use the app", icon: IconPointer },
  { mode: "comment", label: "Comment", icon: IconMessage },
  { mode: "text", label: "Text", icon: IconTypography },
]

function Modes(props: { mode: Protocol.Mode; annotatable: boolean; onChange: (mode: Protocol.Mode) => void }) {
  return (
    <ToggleGroup
      aria-label="Mode"
      size="sm"
      spacing={1}
      value={[props.mode]}
      onValueChange={(value: ReadonlyArray<string>) => {
        const next = modes.find((each) => each.mode === value.at(0))
        props.onChange(next?.mode ?? "cursor")
      }}
    >
      {modes.map((each) => (
        <ToggleGroupItem
          key={each.mode}
          value={each.mode}
          aria-label={each.label}
          title={each.label}
          disabled={each.mode !== "cursor" && !props.annotatable}
          className="text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
        >
          <each.icon />
          {each.mode === "cursor" ? null : <span className="hidden @lg/tab:inline">{each.label}</span>}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

const presetIcons = {
  responsive: IconArrowsMaximize,
  desktop: IconDeviceDesktop,
  tablet: IconDeviceTablet,
  mobile: IconDeviceMobile,
}

function CustomSize(props: {
  viewport: PreviewViewport.Info
  onChange: (viewport: PreviewViewport.Info) => void
  onClose: () => void
}) {
  const [width, setWidth] = useState(() => String(props.viewport.width ?? 1280))
  const [height, setHeight] = useState(props.viewport.height ? String(props.viewport.height) : "")
  const [isChecked, setIsChecked] = useState(false)
  const parsed = PreviewViewport.custom(width, height)
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            setIsChecked(true)
            if (!parsed) return
            props.onChange(parsed)
            props.onClose()
          }}
        >
          <DialogHeader>
            <DialogTitle>Custom size</DialogTitle>
            <DialogDescription>The app lays itself out at this size. Only you see the change.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field data-invalid={isChecked && !parsed}>
              <FieldLabel htmlFor="preview-width">Width in pixels</FieldLabel>
              <Input
                id="preview-width"
                inputMode="numeric"
                value={width}
                aria-invalid={isChecked && !parsed}
                onChange={(event) => setWidth(event.target.value)}
              />
            </Field>
            <Field data-invalid={isChecked && !parsed}>
              <FieldLabel htmlFor="preview-height">Height in pixels</FieldLabel>
              <Input
                id="preview-height"
                inputMode="numeric"
                placeholder="Panel height"
                value={height}
                aria-invalid={isChecked && !parsed}
                onChange={(event) => setHeight(event.target.value)}
              />
            </Field>
          </div>
          {isChecked && !parsed ? (
            <FieldError>
              Use whole numbers from {PreviewViewport.limits.min} to {PreviewViewport.limits.max}.
            </FieldError>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button type="submit">Use size</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function StopDialog(props: { name: string; others: number; onStop: () => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Stop {props.name}?</DialogTitle>
          <DialogDescription>
            {props.others === 1 ? "Another person has" : `${props.others} other people have`} it open. It stops for
            everyone, and unsaved changes in the app are lost.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              props.onStop()
              props.onClose()
            }}
          >
            Stop {props.name}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ZoomRow(props: {
  viewport: PreviewViewport.Info
  scale: number
  onChange: (next: PreviewViewport.Info) => void
}) {
  const zoomTo = (step: 1 | -1) =>
    props.onChange({ ...props.viewport, zoom: PreviewViewport.stepped(props.scale, step) })
  return (
    <div className="flex items-center gap-2 px-2 py-1 text-sm">
      <IconSearch aria-hidden className="size-4 text-muted-foreground" />
      <span className="mr-auto">Zoom</span>
      <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => zoomTo(-1)}>
        <IconMinus />
      </Button>
      <span className="w-10 text-center text-xs text-muted-foreground tabular-nums">
        {PreviewViewport.percent(props.scale)}
      </span>
      <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => zoomTo(1)}>
        <IconPlus />
      </Button>
      <Button
        variant={props.viewport.zoom === undefined ? "secondary" : "ghost"}
        size="sm"
        aria-pressed={props.viewport.zoom === undefined}
        onClick={() => props.onChange({ ...props.viewport, zoom: undefined })}
      >
        Fit
      </Button>
    </div>
  )
}

export interface PreviewToolbarProps {
  readonly name: string
  readonly address: string
  readonly route: string
  readonly back: boolean
  readonly forward: boolean
  readonly connected: boolean
  readonly mode: Protocol.Mode
  readonly viewport: PreviewViewport.Info
  readonly scale: number
  readonly otherViewers: number
  readonly onBack: () => void
  readonly onForward: () => void
  readonly onReload: () => void
  readonly onGoTo: (path: string) => void
  readonly onMode: (mode: Protocol.Mode) => void
  readonly onViewport: (viewport: PreviewViewport.Info) => void
  readonly onOpenTab: () => void
  readonly onCopyLink: (() => void) | undefined
  readonly onLogs: (() => void) | undefined
  readonly onRestart: () => void
  readonly onStop: () => void
}

function MoreMenu(props: PreviewToolbarProps) {
  const [dialog, setDialog] = useState<"size" | "stop">()
  const preset = PreviewViewport.presetOf(props.viewport)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="More preview actions"
              className="text-muted-foreground"
            />
          }
        >
          <IconDots />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-66">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Viewport</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={preset ?? "custom"}
              onValueChange={(value: string) => {
                const next = PreviewViewport.presets.find((each) => each.id === value)
                if (next) props.onViewport({ width: next.width })
              }}
            >
              {PreviewViewport.presets.map((each) => {
                const PresetIcon = presetIcons[each.id]
                return (
                  <DropdownMenuRadioItem key={each.id} value={each.id}>
                    <PresetIcon />
                    {each.label}
                    {each.width ? (
                      <span className="ml-auto pr-4 text-xs text-muted-foreground tabular-nums">{each.width} px</span>
                    ) : null}
                  </DropdownMenuRadioItem>
                )
              })}
            </DropdownMenuRadioGroup>
            <DropdownMenuItem onClick={() => setDialog("size")}>
              <IconTool />
              Custom size…
              {preset ? null : (
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {PreviewViewport.sizeText(props.viewport)}
                </span>
              )}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <ZoomRow viewport={props.viewport} scale={props.scale} onChange={props.onViewport} />
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {props.onCopyLink ? (
              <DropdownMenuItem onClick={props.onCopyLink}>
                <IconLink />
                Copy preview link
              </DropdownMenuItem>
            ) : null}
            {props.onLogs ? (
              <DropdownMenuItem onClick={props.onLogs}>
                <IconTerminal2 />
                Logs
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={props.onRestart}>
              <IconRefresh />
              Restart app
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => (props.otherViewers > 0 ? setDialog("stop") : props.onStop())}
            >
              <IconPlayerStopFilled />
              Stop app
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "size" ? (
        <CustomSize viewport={props.viewport} onChange={props.onViewport} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog === "stop" ? (
        <StopDialog
          name={props.name}
          others={props.otherViewers}
          onStop={props.onStop}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
    </>
  )
}

function Address(props: Pick<PreviewToolbarProps, "address" | "route" | "connected" | "onGoTo">) {
  const [typed, setTyped] = useState<string>()
  const [isWrong, setIsWrong] = useState(false)
  const shown = `${props.address}${props.route}`
  return (
    <form
      className="min-w-16 flex-1"
      onSubmit={(event) => {
        event.preventDefault()
        const path = PreviewViewport.pathIn(props.address, typed ?? shown)
        setIsWrong(path === undefined)
        if (path === undefined) return
        setTyped(undefined)
        props.onGoTo(path)
      }}
    >
      <InputGroup className="h-7">
        <InputGroupAddon>
          <IconLock />
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Address"
          aria-invalid={isWrong}
          title={isWrong ? `Type a page of ${props.address}, such as /cart.` : shown}
          disabled={!props.connected}
          value={typed ?? shown}
          spellCheck={false}
          className="text-xs text-muted-foreground focus:text-foreground"
          onChange={(event) => {
            setIsWrong(false)
            setTyped(event.target.value)
          }}
          onBlur={() => {
            setIsWrong(false)
            setTyped(undefined)
          }}
        />
      </InputGroup>
      {isWrong ? (
        <span role="alert" className="sr-only">
          Type a page of {props.address}, such as /cart.
        </span>
      ) : null}
    </form>
  )
}

export function PreviewToolbar(props: PreviewToolbarProps) {
  return (
    <div role="toolbar" aria-label={`${props.name} preview`} className="flex h-10 shrink-0 items-center gap-0.5 px-2">
      <IconAction icon={IconArrowLeft} label="Back" disabled={!props.connected || !props.back} onClick={props.onBack} />
      <IconAction
        icon={IconArrowRight}
        label="Forward"
        disabled={!props.connected || !props.forward}
        onClick={props.onForward}
      />
      <IconAction icon={IconRefresh} label="Reload" onClick={props.onReload} />
      <Address address={props.address} route={props.route} connected={props.connected} onGoTo={props.onGoTo} />
      <Modes mode={props.mode} annotatable={props.connected} onChange={props.onMode} />
      <IconAction icon={IconExternalLink} label="Open in new tab" onClick={props.onOpenTab} />
      <MoreMenu {...props} />
    </div>
  )
}
