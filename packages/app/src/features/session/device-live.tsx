import { use, useState, type ReactNode } from "react"
import type { Preview } from "@ren/schema/preview"
import { DeviceElements } from "@ren/chat"
import type { PreviewDevice } from "@ren/schema/preview-device"
import type { PreviewNote } from "@ren/schema/preview-note"
import type { Session } from "@ren/schema/session"
import { IconAlertCircle, IconUser } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { cn } from "cn"
import { errorMessage } from "../../lib/errors.js"
import { canShowDevices, canUseDevice, useDevice, type Device } from "../../lib/use-device.js"
import { useElementSize } from "../../lib/use-element-size.js"
import { usePageShown } from "../../lib/use-page-shown.js"
import { usePreviewView } from "../../lib/use-preview-view.js"
import { DeviceInspector } from "./device-inspector.js"
import { DeviceScreen } from "./device-screen.js"
import { SelectionPopover, type DeviceSelection } from "./device-selection.js"
import { DeviceToolbar } from "./device-toolbar.js"
import { NotesContext, type NotesInfo } from "./notes-context.js"
import { PreviewBanner, PreviewBanners } from "./preview-banners.js"
import { PreviewDisplay } from "./preview-display.js"
import { PreviewNotice } from "./preview-notice.js"
import { usePreviewNotes } from "./use-preview-notes.js"
import { usePreviews } from "./use-previews.js"

const maxFailures = 5

const spacing = 24

const bezel = 10

const usualScreen = { width: 9, height: 19.5 }

const layoutOf = (
  space: { readonly width: number; readonly height: number },
  device: Pick<Device, "size" | "turned">,
  options: { readonly framed: boolean; readonly tablet: boolean },
) => {
  const video = device.size ?? usualScreen
  const isSideways = device.turned === "landscape_left" || device.turned === "landscape_right"
  const upright = isSideways ? { width: video.height, height: video.width } : video
  const edge = 2 * (options.framed ? spacing + bezel : 0)
  const scale = Math.max(0, Math.min((space.width - edge) / upright.width, (space.height - edge) / upright.height))
  const width = Math.floor(upright.width * scale)
  const height = Math.floor(upright.height * scale)
  const roundness = options.tablet ? 0.03 : 0.12
  return { width, height, radius: options.framed ? Math.min(width, height) * roundness : 0 }
}

function RequestBanner(props: { name: string; device: Device }) {
  const { control, tell } = props.device
  const request = control.requests.at(0)
  if (!request) return null
  const who = request.name ?? "Ren"
  return (
    <PreviewBanner
      icon={<IconUser aria-hidden className="size-3.5 shrink-0" />}
      actions={
        <>
          <Button variant="ghost" size="sm" onClick={() => tell({ type: "decline", to: request.id })}>
            Keep control
          </Button>
          <Button variant="secondary" size="sm" onClick={() => tell({ type: "give", to: request.id })}>
            Give to {who}
          </Button>
        </>
      }
    >
      {who} wants control of {props.name}.
    </PreviewBanner>
  )
}

function InspectionBanners(props: {
  reattaching: PreviewNote.Info | undefined
  unread: boolean
  onSendWithoutPin: (id: string) => void
  onCancel: () => void
  onRetry: () => void
  onMessage: () => void
}) {
  return (
    <>
      <PreviewBanners
        reattaching={props.reattaching}
        elsewhere={undefined}
        blocked={false}
        onSendWithoutPin={props.onSendWithoutPin}
        onCancel={props.onCancel}
        onGoTo={() => undefined}
        onDismiss={() => undefined}
      />
      {props.unread ? (
        <PreviewBanner
          icon={<IconAlertCircle aria-hidden className="size-3.5 shrink-0 text-destructive" />}
          actions={
            <>
              <Button variant="ghost" size="sm" onClick={props.onRetry}>
                Try again
              </Button>
              <Button variant="ghost" size="sm" onClick={props.onMessage}>
                Write a message
              </Button>
            </>
          }
        >
          Ren couldn’t read the elements on this screen.
        </PreviewBanner>
      ) : null}
    </>
  )
}

function DeviceStage(props: {
  preview: Preview.Info
  platform: PreviewDevice.Reference["platform"]
  device: Device
  usable: boolean
  framed: boolean
  children: (screen: { readonly boxOf: () => DOMRect; readonly container: Element | null }) => ReactNode
  inspector: ReactNode
}) {
  const { preview, device, framed } = props
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const space = useElementSize(area)
  const layout = layoutOf(space, device, { framed, tablet: PreviewDisplay.isTablet(preview) })
  const waiting = device.size ? `Reconnecting to ${preview.name}…` : `Waiting for the screen of ${preview.name}…`
  return (
    <div
      ref={setArea}
      className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden overscroll-contain bg-muted"
    >
      <div
        ref={setFrame}
        className={cn(framed && "box-content border-black bg-black ring-2 ring-border")}
        // oxlint-disable-next-line react/forbid-dom-props -- the corners follow the model of the device
        style={framed ? { borderWidth: bezel, borderRadius: layout.radius + bezel } : {}}
      >
        <DeviceScreen
          name={preview.name}
          platform={props.platform}
          device={device}
          width={layout.width}
          height={layout.height}
          radius={layout.radius}
          usable={props.usable}
          inspecting={Boolean(props.inspector)}
          onCanvas={device.setCanvas}
        >
          {props.inspector}
          {device.isConnected && device.size ? null : (
            <output className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 p-4 text-center text-xs text-white">
              <Spinner />
              {waiting}
            </output>
          )}
        </DeviceScreen>
      </div>
      {props.children({
        boxOf: () => frame?.firstElementChild?.getBoundingClientRect() ?? new DOMRect(),
        container: area,
      })}
    </div>
  )
}

function LiveDevice(props: {
  root: Session.ID
  preview: Preview.Info
  platform: PreviewDevice.Reference["platform"]
  opened: Preview.Opened
  notes: NotesInfo
  visible: boolean
  onLost: (hasShown: boolean) => void
}) {
  const { preview, notes } = props
  const [framed, setFramed] = useState(true)
  const [isCommenting, setIsCommenting] = useState(false)
  const [selection, setSelection] = useState<DeviceSelection>()
  const own = usePreviewNotes(notes, preview, isCommenting ? "comment" : "cursor")
  const reattaching = own.drafts.find((note) => note.id === notes.reattaching)
  const isInspecting = props.visible && (isCommenting || reattaching !== undefined)
  const device = useDevice(props.opened.url, {
    isInspecting,
    onLook: (look) => notes.onLook(preview.id, look),
    onFailed: (message) => toast.error(`${preview.name} didn’t do that`, { description: message }),
    onLost: () => props.onLost(device.size !== undefined),
  })
  const tree = isInspecting ? device.tree : undefined
  const selected = selection?.tree === tree ? selection : undefined
  if (!props.visible && isCommenting) setIsCommenting(false)
  const deselect = () => setSelection(undefined)
  const inspect = (next: boolean) => {
    deselect()
    setIsCommenting(next)
    notes.onReattach(undefined)
  }
  const writeMessage = () => {
    inspect(false)
    notes.onChat()
  }
  const select = (element: PreviewDevice.Element) => {
    if (!tree) return
    if (!reattaching || !DeviceElements.isNamed(element)) return setSelection({ tree, element })
    own.reattach(reattaching.id, DeviceElements.targetOf(tree, element, preview.name))
    setSelection(undefined)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DeviceToolbar
        root={props.root}
        preview={preview}
        device={device}
        inspecting={isInspecting}
        framed={framed}
        onInspect={inspect}
        onFrame={setFramed}
      />
      <RequestBanner name={preview.name} device={device} />
      <InspectionBanners
        reattaching={reattaching}
        unread={tree === null}
        onSendWithoutPin={own.sendWithoutPin}
        onCancel={() => notes.onReattach(undefined)}
        onRetry={device.readAgain}
        onMessage={writeMessage}
      />
      <DeviceStage
        preview={preview}
        platform={props.platform}
        device={device}
        usable={canUseDevice(device) && !isInspecting}
        framed={framed}
        inspector={
          isInspecting ? (
            <DeviceInspector
              tree={tree}
              pins={own.pins}
              selected={selected?.element}
              onSelect={select}
              onNothing={(at) => tree && setSelection({ tree, at })}
              onPin={(id) => {
                notes.onFocus(id)
                notes.onChat()
              }}
              onEscape={() => inspect(false)}
            />
          ) : null
        }
      >
        {(screen) =>
          selected ? (
            <SelectionPopover
              app={preview.name}
              selection={selected}
              screen={screen}
              onSelect={select}
              onSave={(target, words) => {
                own.comment(target, words)
                setSelection(undefined)
              }}
              onMessage={writeMessage}
              onClose={() => setSelection(undefined)}
            />
          ) : null
        }
      </DeviceStage>
    </div>
  )
}

export function DeviceLive(props: {
  root: Session.ID
  preview: Preview.Info
  platform: PreviewDevice.Reference["platform"]
  visible: boolean
}) {
  const { preview } = props
  const notes = use(NotesContext)
  const isPageShown = usePageShown()
  const [failures, setFailures] = useState(0)
  const { refresh } = usePreviews(props.root)
  const view = usePreviewView(props.root, preview, {
    isVisible: props.visible && isPageShown,
    pathOf: () => undefined,
    onLost: refresh,
  })
  const isGivenUp = failures > maxFailures
  if (!canShowDevices())
    return (
      <PreviewNotice
        icon={<IconAlertCircle className="text-destructive" />}
        title={`This browser can’t show ${preview.name}`}
        detail="It can’t play the video of the screen. Open this chat in a current version of Chrome, Edge, Firefox or Safari."
      />
    )
  if (view.error !== undefined || isGivenUp)
    return (
      <PreviewNotice
        icon={<IconAlertCircle className="text-destructive" />}
        title={`Couldn’t open ${preview.name}`}
        detail={isGivenUp ? "The connection to its screen keeps ending." : errorMessage(view.error)}
      >
        <Button
          size="sm"
          onClick={() => {
            setFailures(0)
            view.reopen()
          }}
        >
          Try again
        </Button>
      </PreviewNotice>
    )
  if (!view.opened || !notes)
    return (
      <PreviewNotice
        icon={<Spinner />}
        title={failures > 0 ? `Reconnecting to ${preview.name}…` : `Opening ${preview.name}`}
        detail="Ren is checking your access."
      />
    )
  return (
    <LiveDevice
      key={view.opened.grantID}
      root={props.root}
      preview={preview}
      platform={props.platform}
      opened={view.opened}
      notes={notes}
      visible={props.visible}
      onLost={(hasShown) => {
        setFailures((previous) => (hasShown ? 1 : previous + 1))
        refresh()
        view.reopen()
      }}
    />
  )
}
