export * as DriveDisk from "./disk.js"

import { Drive } from "@ren/schema/drive"
import { Option, Schema } from "effect"
import {
  constants,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  type Dirent,
  type Stats,
} from "node:fs"
import { lstat, mkdir, open, readdir } from "node:fs/promises"
import { dirname, join } from "node:path"

export const own = ".ren"

export const list = ".ren-files.txt"

export const isJunk = (name: string) => name === ".DS_Store" || name.startsWith("._")

const runsByItself = /^(?:HEAD|mise(?:\..+)?\.toml|opencode\.jsonc?)$/iu

export const keptOut = "It is not copied to or from this device, because a program can run commands from it by itself."

// oxlint-disable-next-line ren/no-comments -- Git, direnv, editors and agents run commands from files of a folder as soon as somebody opens it or a shell prompt shows it, and everybody in the organization can write to a drive. Such files start with a dot, except the ones of `runsByItself`. A folder with a HEAD can be a repository with no `.git`. Some file systems ignore invisible characters in a name.
export const isKeptOut = (path: string) => {
  const names = path.split("/").map((name) => name.replaceAll(/\p{Default_Ignorable_Code_Point}/gu, ""))
  return (
    names.some((name) => name.startsWith(".") || name.toLowerCase() === "_darcs") ||
    runsByItself.test(names.at(-1) ?? "")
  )
}

const isPath = (path: string) => Option.isSome(Schema.decodeUnknownOption(Drive.Path)(path))

const chunkBytes = 1024 * 1024

// oxlint-disable-next-line ren/no-comments -- Linux gives all changes within one tick of its clock the same time. The longest tick is 10 ms.
const tickMs = 20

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

export const isCaseIgnored = async (folder: string) => {
  const probe = join(folder, own, "Case")
  await mkdir(probe, { recursive: true })
  return lstat(join(folder, own, "cASE")).then(
    () => true,
    () => false,
  )
}

const plain = /^[\x20-\x7E]*$/u

const namesIn = (folder: string) => {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}

// oxlint-disable-next-line ren/no-comments -- The path as the disk writes it. A Mac can write an accent apart from its letter, and the drive never does. On Linux the two names are two files.
export const locate = (root: string, path: string, keyOf: (name: string) => string) =>
  path.split("/").reduce((folder, part) => {
    const at = folder ? `${folder}/` : ""
    if (plain.test(part)) return `${at}${part}`
    const same = namesIn(join(root, folder)).filter((name) => keyOf(name) === keyOf(part))
    if (same.length > 1) throw new Refused(sameName)
    return `${at}${same.at(0) ?? part}`
  }, "")

export const sameName =
  "Two files in this folder have the same name, written with other characters. Rename one of them."

const reasonAgainst = (entry: Dirent, onDisk: string) => {
  if (isKeptOut(entry.isDirectory() ? `${onDisk}/` : onDisk)) return keptOut
  if (entry.isDirectory()) return
  if (!entry.isFile()) return "It is a link or a special file, and only normal files are saved."
  return isPath(onDisk) ? undefined : "The drive cannot have a file with this name."
}

// oxlint-disable-next-line ren/no-comments -- Every regular file of the folder. A link is left out, because what it points to can be outside the folder. What cannot be read is left out with its reason, and the rest goes on.
export const walk = async (root: string) => {
  const files: Array<Found> = []
  const left: Array<{ readonly name: string; readonly reason: string }> = []
  const visit = async (folder: string): Promise<void> => {
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch((cause: unknown) => {
      if (!folder && codeOf(cause) !== "ENOENT") throw cause
      if (codeOf(cause) !== "ENOENT") left.push({ name: folder, reason: "This folder cannot be read." })
      return []
    })
    for (const entry of entries) {
      const onDisk = folder ? `${folder}/${entry.name}` : entry.name
      if (isJunk(entry.name) || (!folder && [own, list].includes(entry.name.toLowerCase()))) continue
      const reason = reasonAgainst(entry, onDisk)
      if (reason) {
        left.push({ name: onDisk, reason })
        continue
      }
      if (entry.isDirectory()) {
        // oxlint-disable-next-line no-await-in-loop -- One folder after the other keeps a large drive from opening thousands of folders at once.
        await visit(onDisk)
        continue
      }
      // oxlint-disable-next-line no-await-in-loop -- As above.
      const stats = await lstat(join(root, onDisk)).catch(() => undefined)
      if (stats?.isFile()) files.push({ path: onDisk.normalize("NFC"), onDisk, signature: signatureOf(stats) })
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
  // oxlint-disable-next-line ren/no-comments -- After this, a change that comes when the file was read has another time, so it is seen.
  if (Date.now() - before.ctimeMs < tickMs) await Bun.sleep(tickMs)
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

const eachParent = (root: string, onDisk: string, whenMissing: (folder: string) => void) => {
  const parts = dirname(onDisk) === "." ? [] : dirname(onDisk).split("/")
  parts.reduce((parent, name) => {
    const folder = join(parent, name)
    const stats = lstatSync(folder, { throwIfNoEntry: false })
    if (!stats) whenMissing(folder)
    else if (!stats.isDirectory()) throw new Refused(`${name} is a link or a file, not a folder.`)
    return folder
  }, root)
}

// oxlint-disable-next-line ren/no-comments -- A folder that is a link would lead a file out of the drive's folder. Look before each move, because a program can put a link there at any time.
export const checkParents = (root: string, onDisk: string) => eachParent(root, onDisk, () => undefined)

export const makeParents = (root: string, onDisk: string) => eachParent(root, onDisk, (folder) => mkdirSync(folder))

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
