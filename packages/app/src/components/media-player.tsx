import { useRef, useState, type SyntheticEvent } from "react"
import type { SessionMessage } from "@ren/schema/session/message"
import { IconAlertTriangle, IconDownload } from "@tabler/icons-react"
import { IconButton } from "@ren/ui/button"
import { cn } from "cn"
import { Bytes } from "@ren/util/bytes"
import { useDriveFile } from "../lib/use-drive-file.js"

const shared: { playing: HTMLMediaElement | undefined; muted: boolean } = { playing: undefined, muted: false }
type MediaEvent = SyntheticEvent<HTMLMediaElement>

export type DriveItem = { spaceId: string | undefined; file: SessionMessage.DriveFile }

export function useDriveCard({ spaceId, file }: DriveItem, options?: { near: boolean; label?: string }) {
  const drive = useDriveFile(spaceId, file, options)
  const prefix = options?.label ? `${options.label} · ` : ""
  return {
    drive,
    description: drive.deleted ? "Not in the drive" : prefix + Bytes.format(file.size),
    download: drive.deleted
      ? undefined
      : { icon: IconDownload, "aria-label": `Download ${file.name}`, onClick: drive.download },
  }
}

export function MediaPlayer(props: DriveItem & { kind: "video" | "audio" }) {
  const { drive, description, download } = useDriveCard(props)
  const [src, setSrc] = useState<string | null>()
  const failed = src === null
  const resume = useRef<{ time: number; playing: boolean }>(undefined)
  const url = src ?? drive.url
  const Player = props.kind
  const video = Player === "video"
  const name = props.file.name
  const boxed = video || failed || drive.deleted
  const media = {
    ref: (element: HTMLMediaElement | null) => {
      if (element) element.muted = shared.muted
    },
    controls: true,
    preload: "metadata",
    "aria-label": name,
    onError: ({ currentTarget: element }: MediaEvent) => {
      if (resume.current || element.error?.code === MediaError.MEDIA_ERR_DECODE) return setSrc(null)
      resume.current = { time: element.currentTime, playing: !element.paused }
      void drive.refresh().then((next) => setSrc(next && next !== url ? next : null))
    },
    onLoadedMetadata: ({ currentTarget: element }: MediaEvent) => {
      const saved = resume.current
      resume.current = undefined
      if (!saved) return
      element.currentTime = saved.time
      if (saved.playing) void element.play().catch(() => undefined)
    },
    onPlay: ({ currentTarget: element }: MediaEvent) => {
      if (shared.playing !== element) shared.playing?.pause()
      shared.playing = element
    },
    onVolumeChange: (event: MediaEvent) => {
      shared.muted = event.currentTarget.muted
    },
  } as const
  const player = () => {
    if (drive.deleted) return null
    if (failed)
      return (
        <div role="alert" className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
          <IconAlertTriangle className="size-4 shrink-0" />
          This {props.kind} can’t play in your browser
        </div>
      )
    if (!url) return <div className={cn("w-full bg-muted", video ? "aspect-video" : "h-10 rounded-full")} />
    const source = video
      ? { src: `${url}#t=0.001`, playsInline: true, className: "aspect-video w-full bg-black" }
      : { src: url, className: "h-10 w-full" }
    return <Player {...media} {...source} />
  }
  return (
    <div
      data-slot="media-player"
      className={cn(
        "flex w-full flex-col",
        boxed ? "overflow-hidden rounded-xl border bg-card text-card-foreground" : "gap-0.5",
        video ? "max-w-md" : "max-w-sm",
      )}
    >
      {player()}
      <div className={cn("flex items-center gap-2 px-3 py-1.5 text-xs", boxed && !drive.deleted && "border-t")}>
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{description}</span>
        {download ? <IconButton {...download} className="text-muted-foreground" /> : null}
      </div>
    </div>
  )
}
