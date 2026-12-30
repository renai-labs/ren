export * as DriveDisk from "./disk.js"

import { Drive } from "@ren/schema/drive"
import { Option, Schema } from "effect"
import { constants, linkSync, lstatSync, mkdirSync, renameSync, rmSync, type Stats } from "node:fs"
import { lstat, mkdir, open, readdir } from "node:fs/promises"
import { dirname, join } from "node:path"

export const own = ".ren"

export const list = ".ren-files.txt"

const ignored = new Set([".DS_Store", list])

const decodePath = Schema.decodeUnknownOption(Drive.Path)

const chunkBytes = 1024 * 1024

export interface Signature extends Schema.Schema.Type<typeof Signature> {}
export const Signature = Schema.Struct({
  sizeBytes: Schema.Number,
  modifiedAtMs: Schema.Number,
  changedAtMs: Schema.Number,
  inode: Schema.Number,
})

export interface Digest {
  readonly sha256: string
  readonly md5: string
  readonly signature: Signature
}

export interface Found {
  readonly path: string
  readonly onDisk: string
  readonly signature: Signature
}

export const codeOf = (cause: unknown) =>
  cause instanceof Error && "code" in cause && typeof cause.code === "string" ? cause.code : ""

const signatureOf = (stats: Stats): Signature => ({
  sizeBytes: stats.size,
  modifiedAtMs: stats.mtimeMs,
  changedAtMs: stats.ctimeMs,
  inode: stats.ino,
})

export const isSame = (left: Signature, right: Signature) =>
  left.sizeBytes === right.sizeBytes &&
  left.modifiedAtMs === right.modifiedAtMs &&
  left.changedAtMs === right.changedAtMs &&
  left.inode === right.inode

// oxlint-disable-next-line ren/no-comments -- One file for each key. A Mac takes Report.pdf and report.pdf for one file, so there they have one key too.
export const keyOf = (path: string, options: { readonly ignoresCase: boolean }) => {
  const normal = path.normalize("NFC")
  return options.ignoresCase ? normal.toLowerCase() : normal
}

// oxlint-disable-next-line ren/no-comments -- The names that the executor uses itself. A teammate can put a file with such a name in the drive, and it must not replace what the executor knows about the folder.
export const isReserved = (path: string) => {
  const first = path.split("/").at(0)?.toLowerCase()
  return first === own || first === list
}

export const isCaseIgnored = async (folder: string) => {
  const probe = join(folder, own, "Case")
  await mkdir(probe, { recursive: true })
  return lstat(join(folder, own, "cASE")).then(
    () => true,
    () => false,
  )
}

// oxlint-disable-next-line ren/no-comments -- Every regular file of the folder. A link is left out, because what it points to can be outside the folder.
export const walk = async (root: string) => {
  const files: Array<Found> = []
  const left: Array<{ readonly name: string; readonly reason: string }> = []
  const visit = async (folder: string): Promise<void> => {
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch((cause: unknown) => {
      if (codeOf(cause) === "ENOENT") return []
      throw cause
    })
    for (const entry of entries) {
      const onDisk = folder ? `${folder}/${entry.name}` : entry.name
      if (ignored.has(entry.name) || (!folder && entry.name.toLowerCase() === own)) continue
      if (entry.isDirectory()) {
        // oxlint-disable-next-line no-await-in-loop -- One folder after the other keeps a large drive from opening thousands of folders at once.
        await visit(onDisk)
        continue
      }
      if (!entry.isFile()) {
        left.push({ name: onDisk, reason: "It is a link or a special file, and only normal files are saved." })
        continue
      }
      const path = decodePath(onDisk)
      if (Option.isNone(path)) {
        left.push({ name: onDisk, reason: "The drive cannot have a file with this name." })
        continue
      }
      // oxlint-disable-next-line no-await-in-loop -- As above.
      const stats = await lstat(join(root, onDisk)).catch(() => undefined)
      if (stats?.isFile()) files.push({ path: path.value, onDisk, signature: signatureOf(stats) })
    }
  }
  await visit("")
  return { files, left }
}

// oxlint-disable-next-line ren/no-comments -- Undefined when the file changed while it was read: its bytes are then not one version of it.
export const digest = async (file: string): Promise<Digest | undefined> => {
  await using handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  const before = await handle.stat()
  if (!before.isFile()) return undefined
  const sha256 = new Bun.CryptoHasher("sha256")
  const md5 = new Bun.CryptoHasher("md5")
  const buffer = new Uint8Array(chunkBytes)
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- The bytes of one file are read in order.
    const read = await handle.read(buffer, 0, buffer.length)
    if (read.bytesRead === 0) break
    const bytes = buffer.subarray(0, read.bytesRead)
    sha256.update(bytes)
    md5.update(bytes)
  }
  const after = signatureOf(await handle.stat())
  if (!isSame(signatureOf(before), after)) return undefined
  return { sha256: sha256.digest("hex"), md5: md5.digest("hex"), signature: after }
}

export class Refused extends Error {}

export const statOf = (file: string): Signature | undefined => {
  const stats = lstatSync(file, { throwIfNoEntry: false })
  if (!stats) return undefined
  if (!stats.isFile()) throw new Refused("There is a folder or a link with this name.")
  return signatureOf(stats)
}

// oxlint-disable-next-line ren/no-comments -- Makes the folders of a path one by one. A folder that is a link would lead the file out of the drive's folder.
export const makeParents = (root: string, onDisk: string) => {
  const parts = dirname(onDisk) === "." ? [] : dirname(onDisk).split("/")
  parts.reduce((parent, name) => {
    const folder = join(parent, name)
    const stats = lstatSync(folder, { throwIfNoEntry: false })
    if (!stats) mkdirSync(folder)
    else if (!stats.isDirectory()) throw new Refused(`${name} is a link or a file, not a folder.`)
    return folder
  }, root)
}

const cannotLink = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EMLINK", "ENOSYS"])

// oxlint-disable-next-line ren/no-comments -- Gives a file its name only if no file has it yet.
export const moveToFree = (from: string, to: string) => {
  try {
    linkSync(from, to)
  } catch (cause) {
    if (!cannotLink.has(codeOf(cause))) throw cause
    if (lstatSync(to, { throwIfNoEntry: false }))
      throw Object.assign(new Error("The name is taken."), { code: "EEXIST" })
    renameSync(from, to)
    return
  }
  rmSync(from)
}

// oxlint-disable-next-line ren/no-comments -- Puts a new version in the place of a file. The old file keeps a second name first, so a change that a program writes to it at this moment is not lost.
export const replace = (from: string, to: string, kept: string) => {
  try {
    linkSync(to, kept)
  } catch (cause) {
    if (!cannotLink.has(codeOf(cause))) throw cause
    renameSync(to, kept)
  }
  renameSync(from, to)
}
