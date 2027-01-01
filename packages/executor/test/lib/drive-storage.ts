export * as DriveStorage from "./drive-storage.js"

import type { DriveApi } from "@ren/hand-api/drive-api"
import { Effect } from "effect"

interface Stored {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly tag: string
}

const tagOf = (bytes: Uint8Array) => new Bun.CryptoHasher("md5").update(bytes).digest("hex")

const encoder = new TextEncoder()

// oxlint-disable-next-line ren/no-comments -- A small HTTP server that keeps files as Ren's storage does: a tag for each version, conditional uploads, and nothing of an upload that is too short.
export const make = Effect.acquireRelease(
  Effect.sync(() => {
    const files = new Map<string, Stored>()
    const faults = { cutDownloads: false, isExpired: false, isDown: false, losesAnswers: false }
    const get = (stored: Stored | undefined) => {
      if (!stored) return new Response(null, { status: 404 })
      const headers = { etag: `"${stored.tag}"` }
      if (!faults.cutDownloads) return new Response(stored.bytes, { headers })
      return new Response(
        new ReadableStream({
          start: (controller) => {
            controller.enqueue(stored.bytes.subarray(0, Math.floor(stored.bytes.length / 2)))
            controller.error(new Error("cut"))
          },
        }),
        { headers },
      )
    }
    const mayWrite = (headers: Headers, stored: Stored | undefined) => {
      const match = headers.get("if-match")
      if (match) return match === `"${stored?.tag ?? ""}"`
      return !stored || headers.get("if-none-match") !== "*"
    }
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        const path = decodeURIComponent(new URL(request.url).pathname.slice(1))
        const stored = files.get(path)
        if (faults.isExpired) return new Response(null, { status: 403 })
        if (faults.isDown) return new Response(null, { status: 503 })
        if (request.method === "GET") return get(stored)
        const body = await request.bytes().catch(() => undefined)
        if (!body || body.length !== Number(request.headers.get("content-length")))
          return new Response(null, { status: 400 })
        if (!mayWrite(request.headers, stored)) return new Response(null, { status: 412 })
        const tag = tagOf(body)
        files.set(path, { bytes: new Uint8Array(body), tag })
        // oxlint-disable-next-line ren/no-comments -- The version is stored, and the device hears nothing of it.
        if (faults.losesAnswers) return new Response(null, { status: 500 })
        return new Response(null, { headers: { etag: `"${tag}"` } })
      },
    })
    const link = (path: string, headers?: Record<string, string>): DriveApi.Link => ({
      url: `${server.url.origin}/${path.split("/").map(encodeURIComponent).join("/")}`,
      ...(headers && { headers }),
    })
    const conflict = (path: string, count = 1): string => {
      const name = path.replace(/(\.[^./]+)?$/u, (end) => ` (from Laptop${count > 1 ? ` ${count}` : ""})${end}`)
      return files.has(name) ? conflict(path, count + 1) : name
    }
    return {
      server,
      faults,
      put: (path: string, text: string) => {
        const bytes = encoder.encode(text)
        files.set(path, { bytes, tag: tagOf(bytes) })
      },
      remove: (path: string) => files.delete(path),
      text: (path: string) => {
        const stored = files.get(path)
        return stored && new TextDecoder().decode(stored.bytes)
      },
      paths: () => [...files.keys()].toSorted(),
      tag: (path: string) => files.get(path)?.tag,
      list: (): ReadonlyArray<DriveApi.File> =>
        [...files].map(([path, stored]) => ({ path, sizeBytes: stored.bytes.length, tag: stored.tag })),
      link,
      // oxlint-disable-next-line ren/no-comments -- The rule of Ren for an upload: the version that the device changed, or a free name, or a name of its own.
      uploadLink: (
        path: string,
        basedOn: string | null,
      ): { readonly link: DriveApi.Link; readonly saveAs?: string } => {
        const stored = files.get(path)
        if (!stored) return { link: link(path, { "if-none-match": "*" }) }
        if (stored.tag === basedOn) return { link: link(path, { "if-match": `"${basedOn}"` }) }
        const saveAs = conflict(path)
        return { link: link(saveAs, { "if-none-match": "*" }), saveAs }
      },
    }
  }),
  (storage) => Effect.promise(() => storage.server.stop(true)),
)

export type Interface = Effect.Success<typeof make>
