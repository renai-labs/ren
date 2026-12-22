import type { ComponentProps, ReactNode } from "react"
import { IconDownload, IconRefresh, IconX, type Icon } from "@tabler/icons-react"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@ren/ui/attachment"
import { FileIcon } from "@ren/ui/file-icon"
import { DriveFilePreview } from "../../components/file-preview/drive-file-view.js"
import { MediaPlayer, useDriveCard, type DriveItem } from "../../components/media-player.js"
import { ImageTrigger } from "../../components/image-set.js"
import { MediaUnavailable } from "../../components/media-unavailable.js"
import { Bytes } from "@ren/util/bytes"
import { playableKind, useFilePreview, type Files, type Trigger } from "../../lib/use-drive-file.js"
import type { useUploads } from "../../lib/use-uploads.js"
import { useSeen } from "../../lib/use-seen.js"
import { HtmlPage } from "./html-page.js"
import { HtmlPageBridge } from "./html-page-bridge.js"

type FileProps = Pick<ComponentProps<typeof Attachment>, "ref" | "state" | "children" | "className"> & {
  file: { name?: string | undefined; mime?: string | undefined }
  icon?: ReactNode
  title?: string
  titleProps?: Pick<ComponentProps<typeof AttachmentTitle>, "className" | "title">
  actionLabel?: string
  thumbnail?: string | undefined
  onError?: () => void
  onDownload?: (() => void) | undefined
  onRetry?: (() => void) | undefined
  onRemove?: (() => void) | undefined
  disabled?: boolean | undefined
  description?: string | undefined
}

function fileActions(props: FileProps) {
  const { onRemove, onDownload, onRetry } = props
  if (!onRemove && !onDownload && props.state !== "error") return null
  const name = props.actionLabel ?? props.file.name
  const action = (label: string, onClick: FileProps["onRemove"], Glyph: Icon) =>
    onClick ? (
      <AttachmentAction aria-label={`${label} ${name}`} disabled={props.disabled} onClick={onClick}>
        <Glyph />
      </AttachmentAction>
    ) : null
  return (
    <AttachmentActions>
      {!onRemove && action("Download", onDownload, IconDownload)}
      {action("Retry", onRetry, IconRefresh)}
      {action("Remove", onRemove, IconX)}
    </AttachmentActions>
  )
}

function fileMedia({ file, icon, thumbnail, onDownload, onError }: FileProps) {
  if (!thumbnail) return icon ?? <FileIcon name={file.name ?? ""} mime={file.mime} />
  return (
    <ImageTrigger
      src={thumbnail}
      name={file.name ?? "Image"}
      download={onDownload}
      className="size-full cursor-zoom-in"
      image={{ onError }}
    />
  )
}

export function FileAttachment({ ref, ...props }: FileProps) {
  const description = props.description ?? props.file.mime
  return (
    <Attachment ref={ref} state={props.state ?? "done"} className={props.className}>
      <AttachmentMedia variant={props.thumbnail ? "image" : "icon"}>{fileMedia(props)}</AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle {...props.titleProps}>{props.title ?? props.file.name ?? "Attachment"}</AttachmentTitle>
        {description !== undefined ? (
          <AttachmentDescription className={props.description && !props.onRetry ? "tabular-nums" : undefined}>
            {description}
          </AttachmentDescription>
        ) : null}
      </AttachmentContent>
      {props.children}
      {fileActions(props)}
    </Attachment>
  )
}

type UploadProps = Omit<ReturnType<typeof useUploads>, "add"> & { disabled: boolean | undefined }
type Actions = Partial<Pick<UploadProps, "disabled" | "onRemove">>

function DriveFileCard(props: DriveItem & Actions & { trigger: Trigger }) {
  const { file, onRemove: remove } = props
  const { seen, observe } = useSeen()
  const { drive, description, download } = useDriveCard(props, { near: seen })
  if (drive.image && drive.deleted && !remove) return <MediaUnavailable reason={description} title={file.name} />
  const thumbnail = drive.image && !drive.deleted ? drive.url : undefined
  return (
    <FileAttachment
      ref={observe}
      file={file}
      state={drive.deleted ? "error" : "done"}
      thumbnail={thumbnail}
      description={description}
      onError={drive.reload}
      onDownload={download?.onClick}
      onRemove={remove && (() => remove(file.path))}
      disabled={props.disabled}
    >
      {drive.deleted || thumbnail ? null : <AttachmentTrigger {...props.trigger} />}
    </FileAttachment>
  )
}

function useCards(source: Files & Actions) {
  const { trigger, dialog } = useFilePreview(source)
  const card = (file: DriveItem["file"]) => (
    <DriveFileCard key={file.path} {...source} file={file} trigger={trigger(file)} />
  )
  return { card, dialog: dialog ? <DriveFilePreview {...dialog} /> : null }
}

export function DriveFileCards(props: Files & { className?: string | undefined }) {
  const { card, dialog } = useCards(props)
  const cards: ReactNode[] = []
  const inline: ReactNode[] = []
  for (const file of props.files) {
    if (file.mime === "text/html" && file.size <= HtmlPageBridge.maxPageBytes) {
      inline.push(<HtmlPage key={file.path} spaceId={props.spaceId} file={file} />)
      continue
    }
    const kind = playableKind(file.mime)
    if (kind) inline.push(<MediaPlayer key={file.path} spaceId={props.spaceId} file={file} kind={kind} />)
    else cards.push(card(file))
  }
  return (
    <>
      {inline}
      {cards.length > 0 ? <AttachmentGroup className={props.className}>{cards}</AttachmentGroup> : null}
      {dialog}
    </>
  )
}

export function UploadChips(props: UploadProps) {
  const { card, dialog } = useCards(props)
  return (
    <>
      {props.files.map(card)}
      {props.uploads.map((upload) => (
        <FileAttachment
          key={upload.id}
          file={upload}
          state={upload.error ? "error" : "uploading"}
          description={upload.error ?? `Uploading · ${Bytes.format(upload.size)}`}
          disabled={props.disabled}
          onRemove={() => props.onCancel(upload)}
          onRetry={upload.error ? () => props.onRetry(upload) : undefined}
        />
      ))}
      {dialog}
    </>
  )
}
