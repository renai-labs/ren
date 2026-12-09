export * as RenFiles from "./ren-files.js"

import { Settings } from "@ren/schema/settings"
import { Skill } from "@ren/schema/skill"
import { Effect, Predicate, Schema } from "effect"
import { readdir } from "node:fs/promises"
import type { RenSettings } from "./ren.js"

export const directory = new URL("../../ren/", import.meta.url).pathname

const AgentFile = Schema.Struct({
  description: Schema.NonEmptyString,
  isSubagent: Schema.Boolean,
  settings: Settings.Info,
})

const decode = <S extends Schema.Top>(schema: S, path: string) =>
  Effect.flatMap(
    Effect.promise(() => Bun.file(path).text()),
    Schema.decodeUnknownEffect(Schema.fromJsonString(schema)),
  )

// oxlint-disable-next-line ren/no-comments -- Long instructions live in Markdown beside their JSON: instructions.md for the Ren layer, agents/<name>.md for an agent. Instructions set in the JSON win.
const withInstructions = (settings: Settings.Info, path: string) =>
  Effect.promise(async () => {
    const file = Bun.file(path)
    return settings.instructions === undefined && (await file.exists())
      ? { ...settings, instructions: await file.text() }
      : settings
  })

const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u

// oxlint-disable-next-line ren/no-comments -- Each folder of ren/skills is one skill of Ren's own: SKILL.md with name and description, and any other files beside it.
const skill = (name: string) =>
  Effect.promise(async () => {
    const folder = `${directory}skills/${name}`
    const match = frontmatter.exec(await Bun.file(`${folder}/SKILL.md`).text())
    const header: unknown = Bun.YAML.parse(match?.at(1) ?? "")
    const metadata = Predicate.isObject(header) ? header : {}
    const issues = Skill.validate(metadata, name)
    if (issues.length > 0) throw new Error(`ren/skills/${name}: ${issues.join(" ")}`)
    const paths = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: folder }))
    const files = await Promise.all(
      paths
        .filter((path) => path !== "SKILL.md")
        .toSorted()
        .map(async (path) => [path, await Bun.file(`${folder}/${path}`).text()] as const),
    )
    return [
      name,
      {
        type: "content" as const,
        description: String(metadata["description"]),
        requiredCredentials: [],
        instructions: match?.at(2) ?? "",
        files: Object.fromEntries(files),
      },
    ] as const
  })

// oxlint-disable-next-line ren/no-comments -- Ren's own settings, agents and skills from core/ren. A self-hosted Ren passes its own settings file.
export const read = Effect.fnUntraced(function* (options: { readonly settingsFile?: string | undefined } = {}) {
  const files = yield* Effect.promise(() => readdir(`${directory}agents`))
  const defaults: RenSettings.Defaults = {
    settings: yield* withInstructions(
      yield* decode(Settings.Info, options.settingsFile ?? `${directory}settings.json`),
      `${directory}instructions.md`,
    ),
    skills: Object.fromEntries(
      yield* Effect.forEach(
        (yield* Effect.promise(() => readdir(`${directory}skills`, { withFileTypes: true })))
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .toSorted(),
        skill,
      ),
    ),
    agents: yield* Effect.forEach(
      files.filter((file) => file.endsWith(".json")),
      (file) =>
        Effect.gen(function* () {
          const agent = yield* decode(AgentFile, `${directory}agents/${file}`)
          const name = file.slice(0, -".json".length)
          return { ...agent, name, settings: yield* withInstructions(agent.settings, `${directory}agents/${name}.md`) }
        }),
    ),
  }
  return defaults
})
