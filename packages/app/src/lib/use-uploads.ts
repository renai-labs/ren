import { Composer } from "@ren/chat"
import { Uploads } from "@ren/client/react"
import { Drive } from "@ren/schema/drive"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { toast } from "@ren/ui/sonner"
import { FileName } from "@ren/util/file-name"
import { Struct } from "effect"
import { errorMessage } from "./errors.js"
import { Bytes } from "@ren/util/bytes"
import { RouterContext } from "./router-context.js"

export interface Target {
  readonly sessionId: Session.ID
  readonly spaceId: string | undefined
  readonly update: (change: (draft: Composer.Draft) => Composer.Draft) => void
}

export function warnTooLarge(files: ReadonlyArray<File>) {
  const large = files.filter((file) => file.size > Drive.maxUploadBytes)
  if (large.length > 0)
    toast.error(large.length === 1 ? `${large.at(0)?.name ?? "A file"} is too large` : "Some files are too large", {
      description: `A file can be at most ${Bytes.format(Drive.maxUploadBytes)}.`,
    })
}

export const pastedImage = "Pasted image.png"

export const uploadEntry =
  (spaceId: string | undefined, folder: string, taken: Set<string>, target: "task" | "chat" | "drive") =>
  (file: File) => {
    if (file.size > Drive.maxUploadBytes) return
    const drive = target === "drive"
    const local = file.name || (target === "task" ? pastedImage : "Pasted file")
    const free = FileName.free(drive ? folder + file.name : local, taken)
    taken.add(free)
    const path = drive ? free : folder + free
    const name = drive ? FileName.base(path) : free
    const infer = drive || !file.type || (target === "chat" && file.type === "application/octet-stream")
    return { file, spaceId, path, name, mime: infer ? Drive.typeOf(free) : file.type, size: file.size }
  }

export function useDriveUpload(onDone?: () => void) {
  const { client, platform } = RouterContext.useRouterContext()
  const transfer = platform.upload
  if (!transfer) return
  return (entry: Uploads.Entry<File> | undefined) => {
    if (!entry) return Promise.resolve(undefined)
    const { name, path, mime } = entry
    const id = toast.loading(`Uploading ${name}`)
    return Uploads.send(client, transfer, entry).then(
      () => {
        if (onDone) {
          toast.success(`${name} uploaded`, { id })
          onDone()
          return
        }
        toast.dismiss(id)
        return { name, link: Drive.spaceLink(path), image: mime.startsWith("image/") }
      },
      (error: unknown): undefined => {
        const failure = onDone ? "Could not upload" : "Couldn’t upload"
        toast.error(`${failure} ${name}`, { id, description: errorMessage(error) })
      },
    )
  }
}

const unavailable: Uploads.Transfer<Blob> = () => Promise.reject(new Error("Files can’t be attached here"))

export function useUploads(target: Target, draft: Composer.Draft) {
  const { client, platform } = RouterContext.useRouterContext()
  const files = Composer.files(draft)
  const spaceId = target.spaceId
  const queue = Uploads.useQueue({
    client,
    transfer: platform.upload ?? unavailable,
    describe: errorMessage,
    onDone: (upload) =>
      target.update((current) => Composer.withFile(current, Struct.pick(upload, ["path", "name", "mime", "size"]))),
  })
  return {
    spaceId,
    files,
    uploads: queue.uploads,
    add: (incoming: ReadonlyArray<File>) => {
      if (incoming.length === 0 || !spaceId) return
      if (!platform.upload) {
        toast.error("Files can’t be attached here")
        return
      }
      if (files.length + queue.uploads.length + incoming.length > Session.maxDriveFiles) {
        toast.error("Too many files", { description: `A message can attach ${Session.maxDriveFiles} files.` })
        return
      }
      warnTooLarge(incoming)
      const messageId = draft.messageId ?? SessionMessage.ID.create()
      if (!draft.messageId) target.update((current) => Composer.withMessageID(current, messageId))
      const taken = new Set([...files, ...queue.uploads].map((file) => file.name))
      const entry = uploadEntry(spaceId, `${Drive.uploadsOf(target.sessionId, messageId)}/`, taken, "chat")
      queue.start(incoming.flatMap((file) => entry(file) ?? []))
    },
    onRetry: queue.retry,
    onCancel: queue.cancel,
    onRemove: (path: string) => {
      target.update((current) => Composer.withoutFile(current, path))
      if (spaceId) void client.files.delete({ source: "drive", spaceId, path }).catch(() => undefined)
    },
  }
}
