export * as References from "./references.js"

import { rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Failure } from "./failure.js"

export interface Reference {
  readonly name: string
  readonly object: string
}

export const isObject = (text: string) => /^[0-9a-f]{40,64}$/u.test(text)

// oxlint-disable-next-line ren/no-comments -- The rules of `git check-ref-format`. The names come from another machine and go into a file that git trusts.
const forbidden = /[ ~^:?*[\\]|\p{Cc}|\.\.|@\{|\/\/|\/\.|\.lock(?:\/|$)|[/.]$/u

export const isName = (name: string) => /^refs\/[^/]+\/[^/]/u.test(name) && !forbidden.test(name)

// oxlint-disable-next-line ren/no-comments -- Writes every reference of a repository at once. git makes one file for each, which takes half a minute for 10,000 tags, and a Mac cannot keep both V1 and v1 as files.
export const write = (gitDirectory: string, references: ReadonlyArray<Reference>) => {
  const lines = [...new Map(references.map((each) => [each.name, each.object]))]
    .map(([name, object]) => ({ name: Buffer.from(name), line: `${object} ${name}\n` }))
    .toSorted((one, other) => Buffer.compare(one.name, other.name))
    .map((each) => each.line)
  const file = join(gitDirectory, "packed-refs")
  return Failure.attempt(async () => {
    await writeFile(`${file}.new`, `# pack-refs with: sorted \n${lines.join("")}`)
    await rename(`${file}.new`, file)
  })
}
