import { useRef } from "react"
import type { TaskInfo } from "@ren/client"
import { DriveQuery } from "@ren/client/react"
import { Drive } from "@ren/schema/drive"
import { toast } from "@ren/ui/sonner"
import { FileName } from "@ren/util/file-name"
import type { Attached, Upload } from "../components/markdown-editor.js"
import { errorMessage } from "./errors.js"
import { RouterContext } from "./router-context.js"
import { pastedImage, uploadEntry, useDriveUpload, warnTooLarge } from "./use-uploads.js"

type Place = Pick<TaskInfo, "spaceId" | "identifier">
type Task = Place & Pick<TaskInfo, "id">

export function useTaskUploads() {
  const { client } = RouterContext.useRouterContext()
  const send = useDriveUpload()
  if (!send) return
  return async (task: Place, files: ReadonlyArray<File>): ReturnType<Upload> => {
    warnTooLarge(files)
    const folder = `${Drive.taskFolder(task.identifier)}/`
    const input = DriveQuery.listInput({ space: task.spaceId, folder })
    const taken = new Set<string>()
    const list = async (cursor?: string): Promise<void> => {
      const page = await client.files.list({ ...input, ...(cursor && { cursor }) })
      for (const entry of page.entries) taken.add(FileName.base(entry.path))
      if (page.cursor) return list(page.cursor)
    }
    await list()
    const prepare = uploadEntry(task.spaceId, folder, taken, "task")
    return Promise.all(files.map((file) => send(prepare(file))))
  }
}

const withoutLink = (markdown: string, link: string) =>
  markdown.replaceAll(new RegExp(`!?\\[[^\\]]*\\]\\(${link.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\)`, "gu"), "")

export function useHeldFiles() {
  const { client } = RouterContext.useRouterContext()
  const upload = useTaskUploads()
  const held = useRef(new Map<string, File>())
  const hold = (file: File): Attached => {
    const link = URL.createObjectURL(file)
    held.current.set(link, file)
    return { name: file.name || pastedImage, link, image: file.type.startsWith("image/") }
  }
  const send = async (task: Task, markdown: string) => {
    const files = [...held.current].filter(([link]) => markdown.includes(link))
    if (!upload || files.length === 0) return
    const sent = await upload(
      task,
      files.map(([, file]) => file),
    )
    const next = files.reduce((text, [link], index) => {
      held.current.delete(link)
      URL.revokeObjectURL(link)
      const attached = sent.at(index)
      return attached ? text.replaceAll(link, attached.link) : withoutLink(text, link)
    }, markdown)
    await client.task.update({ id: task.id, description: next.trim() })
  }
  return {
    hold: upload && ((files: readonly File[]) => Promise.resolve(files.map(hold))),
    without: (markdown: string) => [...held.current.keys()].reduce(withoutLink, markdown),
    attach: (task: Task, markdown: string) =>
      void send(task, markdown).catch((error: unknown) =>
        toast.error(`Couldn’t add the files to ${task.identifier}`, { description: errorMessage(error) }),
      ),
  }
}
