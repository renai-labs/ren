import { use, useId, useState } from "react"
import type { Preview } from "@ren/schema/preview"
import { PreviewDevice } from "@ren/schema/preview-device"
import type { Session } from "@ren/schema/session"
import {
  IconAppWindow,
  IconArrowLeft,
  IconClock,
  IconDeviceMobileVibration,
  IconDots,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconHome,
  IconLink,
  IconMessage,
  IconPlayerStopFilled,
  IconRefresh,
  IconRotateClockwise,
  IconSunMoon,
  IconTerminal2,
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Schema } from "effect"
import { useCopy } from "../../lib/use-copy.js"
import { canUseDevice, isDeviceLive, type Device } from "../../lib/use-device.js"
import { Platform } from "../../platform/platform.js"
import { ComputerName } from "./computer-name.js"
import { OpenPanel } from "./open-panel.js"
import { PreviewDisplay } from "./preview-display.js"
import { PreviewIconAction } from "./preview-icon-action.js"
import { PreviewState } from "./preview-state.js"
import { PreviewStopDialog } from "./preview-stop-dialog.js"
import { usePreviewActions } from "./use-previews.js"

const isLink = Schema.is(PreviewDevice.Link)

const appearances: Readonly<Record<PreviewDevice.Appearance, string>> = { light: "Light", dark: "Dark" }

const ownerText = (control: PreviewDevice.Control) => {
  const holder = control.holder
  if (!holder) return "Ready for input"
  if (holder.kind === "you") return "You have control"
  if (holder.kind === "agent") return "Ren has control"
  return holder.isSamePerson ? "You have control in another view" : `${holder.name ?? "Another person"} has control`
}

function ControlButton(props: { device: Device }) {
  const { control, tell } = props.device
  const holder = control.holder
  if (!holder) return null
  if (holder.kind === "you")
    return (
      <Button variant="secondary" size="sm" onClick={() => tell({ type: "release" })}>
        Give control back
      </Button>
    )
  if (holder.kind === "agent" || holder.isSamePerson)
    return (
      <Button variant="secondary" size="sm" onClick={() => tell({ type: "take" })}>
        Take control
      </Button>
    )
  return (
    <Button variant="secondary" size="sm" disabled={control.isRequested} onClick={() => tell({ type: "request" })}>
      {control.isRequested ? "Control requested" : "Request control"}
    </Button>
  )
}

function RestartDialog(props: {
  name: string
  noun: string
  others: number
  onRestartApp: (() => void) | undefined
  onRestart: () => void
  onClose: () => void
}) {
  const { onRestartApp } = props
  const watchers = props.others === 1 ? "Another person is" : `${props.others} other people are`
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Restart {props.name}?</DialogTitle>
          <DialogDescription>
            {props.others > 0
              ? `${watchers} watching this ${props.noun}. Restarting stops the app for everyone and clears anything it hasn’t saved.`
              : "Restarting stops the app and clears anything it hasn’t saved."}
            {onRestartApp ? " To reopen only the app, choose Restart app." : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          {onRestartApp ? (
            <Button
              variant="secondary"
              onClick={() => {
                onRestartApp()
                props.onClose()
              }}
            >
              Restart app
            </Button>
          ) : null}
          <Button
            variant="destructive"
            onClick={() => {
              props.onRestart()
              props.onClose()
            }}
          >
            Restart {props.noun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function LinkDialog(props: { name: string; onOpen: (url: string) => void; onClose: () => void }) {
  const id = useId()
  const [url, setUrl] = useState("")
  const [isRefused, setIsRefused] = useState(false)
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Open URL or deep link</DialogTitle>
          <DialogDescription>{props.name} opens it in the app that handles it.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            const link = url.trim()
            if (!isLink(link)) return setIsRefused(true)
            props.onOpen(link)
            props.onClose()
          }}
        >
          <Field data-invalid={isRefused || undefined}>
            <FieldLabel htmlFor={id}>Address</FieldLabel>
            <Input
              id={id}
              value={url}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="url"
              placeholder="myapp://cart"
              aria-invalid={isRefused || undefined}
              onChange={(event) => {
                setUrl(event.target.value)
                setIsRefused(false)
              }}
            />
            {isRefused ? (
              <FieldError>Enter a full address without spaces, such as https://example.com or myapp://cart.</FieldError>
            ) : null}
          </Field>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button type="submit" disabled={url.trim() === ""}>
              Open
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function AppearanceMenu(props: { device: Device; usable: boolean }) {
  const { appearance, send } = props.device
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={!props.usable}>
        <IconSunMoon />
        Appearance
        {appearance ? <span className="ml-auto text-muted-foreground">{appearances[appearance]}</span> : null}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup value={appearance}>
          {PreviewDevice.Appearance.literals.map((each) => (
            <DropdownMenuRadioItem
              key={each}
              value={each}
              closeOnClick
              onClick={() => send({ type: "appearance", appearance: each })}
            >
              {appearances[each]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function OfferedItems(props: { device: Device; usable: boolean; onLink: () => void }) {
  const { device, usable } = props
  const has = (offer: PreviewDevice.Offer) => device.offers.includes(offer)
  if (!has("appearance") && !has("openLink") && !has("shake")) return null
  return (
    <>
      <DropdownMenuGroup>
        {has("appearance") ? <AppearanceMenu device={device} usable={usable} /> : null}
        {has("openLink") ? (
          <DropdownMenuItem disabled={!usable} onClick={props.onLink}>
            <IconExternalLink />
            Open URL or deep link…
          </DropdownMenuItem>
        ) : null}
        {has("shake") ? (
          <DropdownMenuItem disabled={!usable} onClick={() => device.send({ type: "shake" })}>
            <IconDeviceMobileVibration />
            Shake
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  )
}

export interface DeviceToolbarProps {
  readonly root: Session.ID
  readonly preview: Preview.Info
  readonly device: Device
  readonly inspecting: boolean
  readonly framed: boolean
  readonly onInspect: (inspecting: boolean) => void
  readonly onFrame: (framed: boolean) => void
}

function MoreMenu(props: DeviceToolbarProps & { usable: boolean }) {
  const { preview, device } = props
  const platform = Platform.usePlatform()
  const openPanel = use(OpenPanel)
  const copy = useCopy()
  const actions = usePreviewActions(props.root)
  const link = `${platform.appUrl}/sessions/${props.root}?preview=${preview.id}`
  const stop = () => actions.stop(preview)
  const [dialog, setDialog] = useState<"link" | "restart" | "stop">()
  const others = Math.max(0, preview.viewers - 1)
  const noun = PreviewDisplay.noun(preview.kind)
  const restartApp = device.offers.includes("restartApp") ? () => device.send({ type: "restartApp" }) : undefined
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
        <DropdownMenuContent align="end" className="w-60">
          <OfferedItems device={device} usable={props.usable} onLink={() => setDialog("link")} />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => props.onFrame(!props.framed)}>
              {props.framed ? <IconEyeOff /> : <IconEye />}
              {props.framed ? "Hide" : "Show"} {PreviewDisplay.isTablet(preview) ? "tablet" : "phone"} frame
            </DropdownMenuItem>
            {copy ? (
              <DropdownMenuItem onClick={() => copy(link, "Preview link copied")}>
                <IconLink />
                Copy preview link
              </DropdownMenuItem>
            ) : null}
            {openPanel ? (
              <DropdownMenuItem onClick={() => openPanel({ kind: "activity" })}>
                <IconTerminal2 />
                Logs
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {restartApp ? (
              <DropdownMenuItem
                disabled={!props.usable}
                onClick={() => (others > 0 ? setDialog("restart") : restartApp())}
              >
                <IconAppWindow />
                Restart app{others > 0 ? "…" : null}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem disabled={!props.usable} onClick={() => setDialog("restart")}>
              <IconClock />
              Restart {noun}…
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => (others > 0 ? setDialog("stop") : stop())}>
              <IconPlayerStopFilled />
              Stop {noun}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "restart" ? (
        <RestartDialog
          name={preview.name}
          noun={noun}
          others={others}
          onRestartApp={restartApp}
          onRestart={() => device.send({ type: "restartDevice" })}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === "link" ? (
        <LinkDialog
          name={preview.name}
          onOpen={(url) => device.send({ type: "openLink", url })}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === "stop" ? (
        <PreviewStopDialog name={preview.name} others={others} onStop={stop} onClose={() => setDialog(undefined)} />
      ) : null}
    </>
  )
}

export function DeviceToolbar(props: DeviceToolbarProps) {
  const { preview, device, inspecting } = props
  const computer = use(ComputerName)
  const owner = inspecting ? "Inspecting. Ren’s input is paused." : ownerText(device.control)
  const status = [owner, computer].filter(Boolean).join(" · ")
  const action = (input: PreviewDevice.Input) => () => device.send(input)
  const isLive = isDeviceLive(device)
  const usable = canUseDevice(device) && !inspecting
  const connecting = device.size ? "reconnecting" : "starting"
  return (
    <div role="toolbar" aria-label={`${preview.name} preview`} className="flex h-10 shrink-0 items-center gap-0.5 px-2">
      <output className="mr-auto flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
        <PreviewState state={isLive ? "live" : connecting} />
        {isLive ? (
          <span className="truncate" title={status}>
            {status}
          </span>
        ) : null}
      </output>
      {isLive && !inspecting ? <ControlButton device={device} /> : null}
      <Button
        variant={inspecting ? "secondary" : "ghost"}
        size="sm"
        aria-label="Comment"
        aria-pressed={inspecting}
        title="Comment"
        disabled={!isLive && !inspecting}
        className="text-muted-foreground aria-pressed:text-foreground"
        onClick={() => props.onInspect(!inspecting)}
      >
        <IconMessage />
        <span className="hidden @lg/tab:inline">Comment</span>
      </Button>
      <PreviewIconAction
        icon={IconRefresh}
        label="Reload app"
        disabled={!usable}
        onClick={action({ type: "reload" })}
      />
      <PreviewIconAction
        icon={IconRotateClockwise}
        label="Rotate"
        disabled={!usable}
        onClick={action({ type: "rotate" })}
      />
      <PreviewIconAction
        icon={IconHome}
        label="Home"
        disabled={!usable}
        onClick={action({ type: "button", button: "home" })}
      />
      {preview.kind === "android" ? (
        <PreviewIconAction
          icon={IconArrowLeft}
          label="Back"
          disabled={!usable}
          onClick={action({ type: "button", button: "back" })}
        />
      ) : null}
      <MoreMenu {...props} usable={usable} />
    </div>
  )
}
