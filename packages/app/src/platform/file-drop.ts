export * as FileDrop from "./file-drop.js"

import { useEffect, useEffectEvent, useState, type ChangeEvent } from "react"

export const input = (onFiles: (files: File[]) => void) => ({
  type: "file",
  multiple: true,
  hidden: true,
  onChange: (event: ChangeEvent<HTMLInputElement>) => {
    onFiles([...(event.target.files ?? [])])
    event.target.value = ""
  },
})

const hasFiles = (event: DragEvent): event is DragEvent & { dataTransfer: DataTransfer } =>
  event.dataTransfer?.types.includes("Files") === true

export interface Entry {
  readonly name: string
  readonly isFolder: boolean
  readonly files: ReadonlyArray<{ readonly path: string; readonly file: File }>
}

const isFolderEntry = (entry: FileSystemEntry): entry is FileSystemDirectoryEntry => entry.isDirectory

const isFileEntry = (entry: FileSystemEntry): entry is FileSystemFileEntry => entry.isFile

async function filesOf(entry: FileSystemEntry, prefix?: string): Promise<Entry["files"]> {
  if (isFileEntry(entry)) {
    const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject))
    return [{ path: `${prefix ?? ""}${entry.name}`, file }]
  }
  if (!isFolderEntry(entry)) return []
  const reader = entry.createReader()
  const children: FileSystemEntry[] = []
  const read = async (): Promise<void> => {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (batch.length === 0) return
    for (const child of batch) children.push(child)
    return read()
  }
  await read()
  const path = prefix === undefined ? "" : `${prefix}${entry.name}/`
  return (await Promise.all(children.map((child) => filesOf(child, path)))).flat()
}

export const fromInput = (files: ReadonlyArray<File>): ReadonlyArray<Entry> => {
  const byFolder = Map.groupBy(files, (file) => file.webkitRelativePath.split("/").at(0) ?? "")
  return [...byFolder].map(([name, inside]) => ({
    name,
    isFolder: name !== "",
    files: inside.map((file) => ({ path: file.webkitRelativePath.split("/").slice(1).join("/") || file.name, file })),
  }))
}

export function useEntries(onEntries: (entries: Promise<ReadonlyArray<Entry>>) => void) {
  return useDrop((transfer) => {
    const entries = [...transfer.items].flatMap((item) => item.webkitGetAsEntry() ?? [])
    const read = async (entry: FileSystemEntry) => ({
      name: entry.name,
      isFolder: entry.isDirectory,
      files: await filesOf(entry),
    })
    onEntries(Promise.all(entries.map(read)))
  })
}

export function use(onFiles: (files: ReadonlyArray<File>) => void) {
  return useDrop((transfer) => onFiles([...transfer.files]))
}

function useDrop(onDrop: (transfer: DataTransfer) => void) {
  const [dragging, setDragging] = useState(false)
  const dropped = useEffectEvent(onDrop)
  useEffect(() => {
    let depth = 0
    const drag = (event: DragEvent) => {
      if (!hasFiles(event)) return
      if (event.type === "dragenter" || event.type === "dragleave") {
        depth = event.type === "dragenter" ? depth + 1 : Math.max(0, depth - 1)
        return setDragging(depth > 0)
      }
      event.preventDefault()
      if (event.type === "dragover") return
      depth = 0
      setDragging(false)
      dropped(event.dataTransfer)
    }
    const controller = new AbortController()
    for (const type of ["dragenter", "dragover", "dragleave", "drop"] as const)
      window.addEventListener(type, drag, { signal: controller.signal })
    return () => controller.abort()
  }, [])
  return dragging
}
