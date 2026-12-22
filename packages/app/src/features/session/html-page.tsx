import { useRef, useState } from "react"
import { IconArrowsDiagonal, IconDownload, IconX } from "@tabler/icons-react"
import { useQuery } from "@tanstack/react-query"
import { Button, IconButton } from "@ren/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@ren/ui/dialog"
import { Tip } from "@ren/ui/tooltip"
import { useZoom } from "../../components/file-preview/page-field.js"
import type { DriveItem } from "../../components/media-player.js"
import { errorStatus } from "../../lib/errors.js"
import { useDriveFile } from "../../lib/use-drive-file.js"
import { usePageFrame, type Frame, type FrameImage } from "../../lib/use-page-frame.js"
import { PageHeights } from "../../lib/page-heights.js"
import { Platform } from "../../platform/platform.js"
import { HtmlPageBridge } from "./html-page-bridge.js"

export function PreviewStatus(props: { children?: string; onRetry?: () => void }) {
  return (
    <p className="flex h-20 items-center justify-center gap-1 text-xs text-muted-foreground">
      {props.children ?? "Unable to load the preview"}
      {props.onRetry ? (
        <Button variant="ghost" size="sm" onClick={props.onRetry}>
          Retry
        </Button>
      ) : null}
    </p>
  )
}

function PageFrame(props: Frame & { zoom: number }) {
  const { ref, height } = usePageFrame(props)
  const [loaded, setLoaded] = useState<string | null>()
  if (loaded === null) return <PreviewStatus>Blocked: this page tried to open another site</PreviewStatus>
  return (
    <iframe
      ref={ref}
      title={props.title}
      srcDoc={props.srcdoc}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      allow=""
      onLoad={() => setLoaded((previous) => (previous === null || previous === props.srcdoc ? null : props.srcdoc))}
      // oxlint-disable-next-line react/forbid-dom-props -- the height this page measured last time, until it measures itself again
      style={{ height }}
      className="block h-20 min-h-20 w-full border-0 opacity-0 transition-opacity duration-150 ease-out data-ready:opacity-100 motion-reduce:transition-none"
    />
  )
}

function PagePreview({ frame, onDownload }: { frame: Frame; onDownload: () => void }) {
  const zoom = useZoom(100)
  const close = useRef<HTMLButtonElement>(null)
  return (
    <Dialog>
      <PageFrame {...frame} zoom={100} />
      <div className="absolute end-2 top-2 flex gap-1 opacity-0 transition-opacity duration-150 group-hover/page:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        <Tip label="Open full screen" side="left">
          <DialogTrigger
            aria-label="Open full screen"
            render={
              <Button variant="secondary" size="icon-sm" className="bg-background/70 shadow-sm backdrop-blur-sm" />
            }
          >
            <IconArrowsDiagonal />
          </DialogTrigger>
        </Tip>
      </div>
      <DialogContent
        showCloseButton={false}
        initialFocus={close}
        overlayClassName="[--ov-backdrop:rgb(var(--ui-scrim-rgb)/0.8)]"
        layout="fill"
        flush
        className="w-[min(92vw,--spacing(294))] max-w-none gap-2 overflow-visible bg-transparent p-0 shadow-none [--button-ink:var(--ui-accent-fg)] [--ui-hover:color-mix(in_oklab,var(--button-ink)_15%,transparent)] [--ui-text-2:var(--button-ink)] sm:max-w-none"
      >
        <DialogTitle className="sr-only">{frame.title}</DialogTitle>
        <DialogClose
          ref={close}
          render={<IconButton icon={IconX} aria-label="Close" className="absolute -top-9 right-0" />}
        />
        <div className="max-h-[min(86vh,calc(100vh-(--spacing(40))))] scrollbar-thin overflow-y-auto overscroll-contain rounded-lg bg-background p-4 shadow-dialog">
          <PageFrame {...frame} id={`${frame.id}:full`} zoom={zoom.percent} />
        </div>
        <div className="flex min-w-0 items-center justify-center gap-3 text-xs text-primary-foreground">
          <span className="truncate">{frame.title}</span>
          <div className="flex shrink-0 items-center gap-1">
            {zoom.controls}
            <IconButton icon={IconDownload} aria-label="Download HTML" onClick={onDownload} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function HtmlPage(props: DriveItem) {
  const platform = Platform.usePlatform()
  const drive = useDriveFile(props.spaceId, props.file)
  const page = useQuery({
    // ast-grep-ignore: no-query-key-literal -- reads the page's bytes through its signed drive link, not the API
    queryKey: ["html-page", props.spaceId, props.file.path, props.file.size],
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async (context) => {
      const html = new TextDecoder().decode(await drive.bytes(context.signal))
      const doc = new DOMParser().parseFromString(html, "text/html")
      const meta = doc.createElement("meta")
      meta.httpEquiv = "Content-Security-Policy"
      meta.content = HtmlPageBridge.policy
      const script = doc.createElement("script")
      script.textContent = HtmlPageBridge.script
      doc.head.prepend(meta, script)
      return {
        srcdoc: `<!doctype html>${doc.documentElement.outerHTML}`,
        title: doc.title.trim() || props.file.name,
      }
    },
  })
  const [image, setImage] = useState<FrameImage>()
  const id = `${props.file.path}:${props.file.size}`
  const title = page.data?.title ?? props.file.name
  if (page.isError)
    return (
      <PreviewStatus onRetry={() => void page.refetch()}>
        {errorStatus(page.error) === 404 ? `${title} is not in the drive` : `Unable to load ${title}`}
      </PreviewStatus>
    )
  return (
    <div className="group/page relative w-full">
      {page.data ? (
        <PagePreview frame={{ ...page.data, id, onImage: setImage }} onDownload={drive.download} />
      ) : (
        // oxlint-disable-next-line react/forbid-dom-props -- keeps the page's last height while its bytes load
        <div className="h-20" style={{ height: PageHeights.get(platform.storage, id) }} />
      )}
      <Dialog
        open={image !== undefined}
        onOpenChange={(open) => {
          if (!open) setImage(undefined)
        }}
      >
        <DialogContent
          layout="fit"
          className="w-fit max-w-[min(92vw,--spacing(300))] gap-2 p-2 sm:max-w-[min(92vw,--spacing(300))]"
        >
          <DialogTitle className="sr-only">{image?.alt || "Image"}</DialogTitle>
          <img
            src={image?.src}
            alt={image?.alt ?? ""}
            className="h-[min(70vh,--spacing(180))] max-h-[85vh] w-auto max-w-full rounded-md object-contain"
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
