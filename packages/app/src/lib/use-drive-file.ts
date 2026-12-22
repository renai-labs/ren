import { useRef, useState } from "react"
import { DriveQuery } from "@ren/client/react"
import type { SessionMessage } from "@ren/schema/session/message"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { errorStatus, reportFailure } from "./errors.js"
import { RouterContext } from "./router-context.js"

const probe = typeof document === "undefined" ? undefined : document.createElement("video")

export const playableKind = (mime: string) => {
  if (!probe?.canPlayType(mime)) return
  if (mime.startsWith("video/")) return "video"
  return mime.startsWith("audio/") ? "audio" : undefined
}

function useDriveAccess(spaceId: string | undefined) {
  const { api, platform, queryClient } = RouterContext.useRouterContext()
  const link = (path: string, disposition: "inline" | "attachment") =>
    DriveQuery.link(api, { ...(spaceId && { spaceId }), path, disposition })
  const download = async (path: string) => {
    const found = await queryClient.query(link(path, "attachment"))
    if (platform.redirect) platform.redirect(found.url)
    else platform.openExternal(found.url)
  }
  return { link, download, queryClient }
}

export const useDriveLink = (spaceId: string | undefined) => useDriveAccess(spaceId).link

export const useDriveDownload = (spaceId: string | undefined) => useDriveAccess(spaceId).download

export type Files = { spaceId: string | undefined; files: ReadonlyArray<SessionMessage.DriveFile> }

export type Trigger = { "aria-label": string; onClick: () => void }

export function useFilePreview({ files, spaceId }: Files, onOpen?: (file: SessionMessage.DriveFile) => void) {
  const navigate = useNavigate()
  const [path, setPath] = useState<string>()
  const current = path === undefined ? undefined : files.find((file) => file.path === path)
  if (path !== undefined && !current) setPath(undefined)
  const file = current ?? files[0]
  return {
    trigger: (item: SessionMessage.DriveFile): Trigger => ({
      "aria-label": `Open ${item.name}`,
      onClick: () => (onOpen ? onOpen(item) : setPath(item.path)),
    }),
    dialog: !onOpen &&
      file && {
        space: spaceId,
        file,
        open: current !== undefined,
        onOpenChange: (open: boolean) => {
          if (!open) setPath(undefined)
        },
        onFolder: (folder: string) => void navigate({ to: "/drive", search: { space: spaceId, folder } }),
      },
  }
}

export function useDriveFile(
  spaceId: string | undefined,
  file: SessionMessage.DriveFile,
  options?: { readonly near?: boolean; readonly preview?: boolean },
) {
  const drive = useDriveAccess(spaceId)
  const [gone, setGone] = useState(false)
  const reloaded = useRef(false)
  const image = file.mime.startsWith("image/")
  const link = drive.link(file.path, "inline")
  const shown = useQuery({
    ...link,
    enabled:
      (options?.preview || Boolean(spaceId)) &&
      !gone &&
      (options?.near ?? true) &&
      (image || playableKind(file.mime) !== undefined),
  })
  return {
    image,
    link: shown,
    url: shown.data?.url,
    failed: shown.isLoadingError,
    deleted: gone || errorStatus(shown.error) === 404,
    refresh: () => shown.refetch().then((next) => next.data?.url),
    reload: () => {
      if (reloaded.current) return
      reloaded.current = true
      void shown.refetch()
    },
    bytes: async (signal: AbortSignal, limit?: number) => {
      const found = await drive.queryClient.query(link)
      // oxlint-disable-next-line no-restricted-globals -- the signed drive link is not a Ren API call and carries no Ren token
      const response = await fetch(found.url, { credentials: "omit", signal })
      if (!response.ok) throw new Error(`UnexpectedStatus: ${response.status}`)
      if (limit === undefined || !response.body) return response.arrayBuffer()
      const reader = response.body.getReader()
      const bytes = new Uint8Array(limit)
      let size = 0
      while (size < limit) {
        // oxlint-disable-next-line no-await-in-loop -- read only as far as the preview needs and cancel the rest
        const next = await reader.read()
        if (next.done) return bytes.buffer.slice(0, size)
        bytes.set(next.value.subarray(0, limit - size), size)
        size += next.value.byteLength
      }
      void reader.cancel().catch(() => undefined)
      return bytes.buffer
    },
    download: () =>
      void drive.download(file.path).catch((error: unknown) => {
        if (errorStatus(error) === 404) setGone(true)
        else reportFailure(`Could not open ${file.name}`)(error)
      }),
  }
}
