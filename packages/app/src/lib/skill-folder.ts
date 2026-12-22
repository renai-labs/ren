export * as SkillFolder from "./skill-folder.js"

import { Skill } from "@ren/schema/skill"
import { Slug } from "@ren/util/slug"
import { Array, Predicate, Result, Schema } from "effect"
import { Spec } from "./spec.js"
import type { FileDrop } from "../platform/file-drop.js"

export type Refusal = { readonly name: string; readonly problems: ReadonlyArray<string> }
export type Read =
  | { readonly _tag: "added"; readonly skills: ReadonlyArray<{ readonly slug: string; readonly skill: Skill.Content }> }
  | { readonly _tag: "refused"; readonly folders: ReadonlyArray<Refusal> }

type Folder = FileDrop.Entry

const manifestOf = (folder: Folder) =>
  folder.files.findLast((each) => each.path === "SKILL.md") ?? folder.files.findLast((each) => each.path === "skill.md")

const decodeMetadata = Spec.decoder(Schema.Struct({ requiredCredentials: Skill.Content.fields.requiredCredentials }))

const utf8 = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true })
const textOf = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return bytes.includes(0) ? undefined : Result.getOrUndefined(Result.try(() => utf8.decode(bytes)))
}

const readOne = async (folder: Folder) => {
  const manifest = manifestOf(folder)
  if (!manifest) return Result.fail({ name: folder.name, problems: ["Missing required file: SKILL.md"] })
  const others = folder.files.filter((each) => each !== manifest && each.path.split("/").at(-1) !== ".DS_Store")
  const [text, texts] = await Promise.all([
    textOf(manifest.file),
    Promise.all(others.map(async (each) => ({ path: each.path, text: await textOf(each.file) }))),
  ])
  const [files, binary] = Array.partition(texts, ({ path, text }) =>
    text === undefined ? Result.fail(`${path} is not a text file`) : Result.succeed([path, text] as const),
  )
  const refuse = (problems: readonly string[]) => Result.fail({ name: folder.name, problems: [...problems, ...binary] })
  if (text === undefined) return refuse([`${manifest.path} is not a text file`])
  if (!text.startsWith("---")) return refuse(["SKILL.md must start with YAML frontmatter (---)"])
  const end = text.indexOf("---", 3)
  if (end === -1) return refuse(["SKILL.md frontmatter not properly closed with ---"])
  const parsed = Spec.parse(text.slice(3, end))
  if (Result.isFailure(parsed)) return refuse([`Invalid YAML in frontmatter: ${parsed.failure.join(" ")}`])
  const metadata = parsed.success
  if (!Predicate.isObject(metadata)) return refuse(["SKILL.md frontmatter must be a YAML mapping"])
  const decoded = decodeMetadata(Predicate.isObject(metadata.metadata) ? metadata.metadata : {})
  const problems = Skill.validate(metadata, folder.name)
  if (decoded._tag === "invalid")
    return refuse([...problems, ...decoded.problems.map((issue) => `metadata.${Spec.label(issue)}`)])
  if (problems.length || binary.length) return refuse(problems)
  return Result.succeed({
    slug: String(metadata.name).trim(),
    skill: {
      type: "content",
      description: String(metadata.description),
      requiredCredentials: decoded.declaration.requiredCredentials,
      instructions: text.slice(end + 3).trim(),
      files: Object.fromEntries(files),
    } satisfies Skill.Content,
  })
}

const skillFoldersOf = (folder: Folder): ReadonlyArray<Folder> => {
  if (manifestOf(folder)) return [folder]
  const nested = folder.files.filter((each) => each.path.includes("/"))
  const inner = Map.groupBy(nested, (each) => each.path.slice(0, each.path.indexOf("/")))
  const skills = [...inner]
    .map(([name, files]) => ({
      name,
      isFolder: true,
      files: files.map((each) => ({ path: each.path.slice(name.length + 1), file: each.file })),
    }))
    .filter(manifestOf)
  return skills.length > 0 ? skills : [folder]
}

export const read = async (dropped: ReadonlyArray<Folder>): Promise<Read> => {
  if (!dropped.length)
    return { _tag: "refused", folders: [{ name: "the drop", problems: ["Drop a folder that holds a SKILL.md."] }] }
  const { loose = [], folders = [] } = Object.groupBy(dropped, (each) => (each.isFolder ? "folders" : "loose"))
  const files = loose.map(({ name }) =>
    Result.fail({ name, problems: [`“${name}” is a file. Drop the skill’s folder.`] }),
  )
  const results = await Promise.all(folders.flatMap(skillFoldersOf).map(readOne))
  const [skills, refused] = Array.separate([...files, ...results])
  return refused.length ? { _tag: "refused", folders: refused } : { _tag: "added", skills }
}

const github = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\/tree\/([^/\s]+)(?:\/(\S+?))?)?\/?$/u

export const fromGitHub = (text: string) => {
  const match = github.exec(text.trim())
  const owner = match?.[1]
  const repository = match?.[2]
  if (!owner || !repository) return
  const path = match[4] ?? "."
  return {
    slug: Slug.of(path === "." ? repository : (path.split("/").at(-1) ?? repository), 64),
    skill: {
      type: "upstream",
      requiredCredentials: [],
      upstream: {
        url: `https://github.com/${owner}/${repository}.git`,
        ...(match[3] && { ref: match[3] }),
        path,
      },
    } satisfies Skill.Upstream,
  }
}
