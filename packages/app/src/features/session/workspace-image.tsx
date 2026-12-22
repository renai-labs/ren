import type { ChatAtoms } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { IconDownload, IconPhoto } from "@tabler/icons-react"
import { Cause } from "effect"
import { AsyncResult } from "effect/reactivity"
import { AttachmentAction, AttachmentActions } from "@ren/ui/attachment"
import { Link } from "@ren/ui/link"
import { ImageThumbnail } from "../../components/image-set.js"
import { MediaLoading, MediaUnavailable } from "../../components/media-unavailable.js"
import { errorStatus } from "../../lib/errors.js"
import { Bytes } from "@ren/util/bytes"
import { FileAttachment } from "./attachments.js"

const dataUrlBytes = (src: string) => {
  const base64 = /^data:[^,;]*;base64,(.*)$/su.exec(src)?.[1]
  return base64 === undefined ? undefined : Math.floor((base64.length * 3) / 4) - (/=*$/u.exec(base64)?.[0].length ?? 0)
}

type ImageProps = ChatAtoms.PathView & { alt: string; inline: boolean }

export function WorkspaceImage(props: ImageProps & { src?: string | undefined }) {
  if (props.src) return <ImagePreview {...props} src={props.src} />
  return <FileImage {...props} />
}

function FileImage(props: ImageProps) {
  const read = ChatReact.useFile({ root: props.root, path: props.path })
  if (AsyncResult.isFailure(read.result))
    return errorStatus(Cause.squash(read.result.cause)) === 404 ? (
      <MediaUnavailable reason="Not in the workspace" />
    ) : (
      <MediaUnavailable reason="Couldn't load" onRetry={read.refresh} />
    )
  if (!AsyncResult.isSuccess(read.result)) return <MediaLoading />
  const file = read.result.value
  if (file.truncated) return <MediaUnavailable reason="Too large to preview" />
  if (file.encoding !== "base64" || !/^image\/(?:png|jpeg|webp|gif|avif)$/u.test(file.mime))
    return <MediaUnavailable reason="Not an image" />
  return <ImagePreview {...props} src={`data:${file.mime};base64,${file.content}`} size={file.size} />
}

function ImagePreview(props: ImageProps & { src: string; size?: number }) {
  const name = props.path.split("/").at(-1) ?? props.path
  const image = <ImageThumbnail src={props.src} name={props.alt || name} inline={props.inline} />
  if (props.inline) return image
  const size = props.size ?? dataUrlBytes(props.src)
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-1">
      {image}
      <FileAttachment
        file={{ name }}
        className="w-full max-w-64 min-w-0"
        icon={<IconPhoto />}
        titleProps={{ title: name, className: "line-clamp-2 break-all whitespace-normal" }}
        description={size === undefined ? undefined : Bytes.format(size)}
      >
        <AttachmentActions>
          <AttachmentAction
            aria-label={`Save ${name}`}
            nativeButton={false}
            render={<Link appearance="plain" href={props.src} download={name} />}
          >
            <IconDownload />
          </AttachmentAction>
        </AttachmentActions>
      </FileAttachment>
    </div>
  )
}
