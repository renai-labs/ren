export * as Git from "./git.js"

import type { SessionFiles } from "@ren/schema/session-files"
import { Duration, Effect, Predicate, Stream } from "effect"
import { ChildProcess, type ChildProcessSpawner } from "effect/process"
import { readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { Failure } from "./failure.js"
import { References } from "./references.js"

const keptChars = 2000

const settings = [
  "core.hooksPath=/dev/null",
  "core.fsmonitor=false",
  "gc.auto=0",
  "maintenance.auto=false",
  "core.fileMode=true",
  "submodule.recurse=false",
  "fetch.recurseSubmodules=false",
].flatMap((setting) => ["-c", setting])

const ownVariables = {
  LC_ALL: "C",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_AUTHOR_NAME: "Ren",
  GIT_AUTHOR_EMAIL: "ren@localhost",
  GIT_COMMITTER_NAME: "Ren",
  GIT_COMMITTER_EMAIL: "ren@localhost",
}

const ofAnotherRepository =
  /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|PREFIX|NAMESPACE|SHALLOW_FILE|DEFAULT_REF_FORMAT|DEFAULT_HASH|TRACE.*|CURL_VERBOSE)$/u

const addressOf = { worktree: ["--git-dir=.git", "--work-tree=."], bare: ["--git-dir=."], none: [] }

const withoutSecrets = (text: string) =>
  text.replaceAll(/:\/\/[^\s'"]*@/gu, "://").replaceAll(/([a-z]:\/\/[^\s'"?]*)\?[^\s'"]*/giu, "$1")

export interface Setting {
  readonly key: string
  readonly value: string
}

export interface Options {
  readonly directory: string
  readonly repository: keyof typeof addressOf
  readonly input?: string
  readonly variables?: Readonly<Record<string, string>>
  readonly settings?: ReadonlyArray<Setting>
}

// oxlint-disable-next-line ren/no-comments -- A key can have any character, also `=`, which `-c` cannot take. The settings come after the ones that the variables have.
const withSettings = (
  variables: Readonly<Record<string, string>>,
  added: ReadonlyArray<Setting>,
): Readonly<Record<string, string>> => {
  const count = Number(variables.GIT_CONFIG_COUNT ?? "0")
  return {
    ...variables,
    GIT_CONFIG_COUNT: String(count + added.length),
    ...Object.fromEntries(
      added.flatMap((setting, index) => [
        [`GIT_CONFIG_KEY_${count + index}`, setting.key],
        [`GIT_CONFIG_VALUE_${count + index}`, setting.value],
      ]),
    ),
  }
}

export type Run = (args: ReadonlyArray<string>, options: Options) => Effect.Effect<string, Failure.Failed>

export const make = (hand: {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly variables: () => Readonly<Record<string, string>>
}): Run =>
  Effect.fnUntraced(function* (args, options) {
    const inherited = Object.fromEntries(
      Object.entries(hand.variables()).filter((variable) => !ofAnotherRepository.test(variable.at(0) ?? "")),
    )
    const notStarted = (reason: string) => new Failure.Failed({ message: `git did not start: ${reason}` })
    const handle = yield* hand.spawner
      .spawn(
        ChildProcess.make("git", [...settings, ...addressOf[options.repository], ...args], {
          cwd: options.directory,
          env: withSettings({ ...inherited, ...ownVariables, ...options.variables }, options.settings ?? []),
          extendEnv: false,
          stdin: !options.input
            ? "ignore"
            : { stream: Stream.make(new TextEncoder().encode(options.input)), endOnDone: true },
          killSignal: "SIGTERM",
          forceKillAfter: Duration.seconds(5),
        }),
      )
      .pipe(
        Effect.mapError((error) => notStarted(error.message)),
        Effect.catchDefect((defect) => Effect.fail(notStarted(String(defect)))),
      )
    const result = yield* Effect.all(
      {
        stdout: handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        stderr: handle.stderr.pipe(
          Stream.decodeText(),
          Stream.runFold(
            () => "",
            (kept, text) => (kept + text).slice(-keptChars),
          ),
        ),
        exitCode: handle.exitCode,
      },
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError((error) => new Failure.Failed({ message: `git ${args.at(0)}: ${error.message}` })))
    if (result.exitCode === 0) return result.stdout
    return yield* new Failure.Failed({
      message: `git ${args.at(0)}: ${withoutSecrets(result.stderr).trim() || `exit code ${result.exitCode}`}`,
      exitCode: result.exitCode,
    })
  }, Effect.scoped)

// oxlint-disable-next-line ren/no-comments -- Hooks in the settings of the user run for a new repository too, so it is made without those settings.
export const init = (run: Run, directory: string, ...options: ReadonlyArray<string>) =>
  run(["init", "--quiet", "--template=", ...options], {
    directory,
    repository: "none",
    variables: { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
  })

export const remoteCommitsOf = (repository: SessionFiles.Repository) => [
  ...(repository.base ? [repository.base] : []),
  ...(repository.remoteCommits ?? []),
]

export const missingOf = Effect.fnUntraced(function* (run: Run, at: Options, objects: ReadonlyArray<string>) {
  if (objects.length === 0) return []
  const found = yield* run(["cat-file", "--batch-check=%(objectname)"], {
    ...at,
    input: objects.map((object) => `${object}\n`).join(""),
  })
  return linesOf(found).flatMap((line) => (line.endsWith(" missing") ? [line.slice(0, line.indexOf(" "))] : []))
})

export const lostBy = (path: string, commit: string) =>
  new Failure.Failed({
    message: `The remote of ${path} no longer has the commit ${commit}, which this chat builds on. Run “git fetch --prune” in ${path}, and delete the branch that has the commit if nobody needs it. If only a tag has it, make a branch of it. Then try again, or move without files.`,
  })

// oxlint-disable-next-line ren/no-comments -- These come from another machine. Where git expects a commit, it also takes an option, and some options run a command.
export const checkCommits = (repository: SessionFiles.Repository) =>
  Effect.forEach(
    [repository.head, ...remoteCommitsOf(repository)].filter(Predicate.isNotNull),
    (commit) =>
      References.isObject(commit)
        ? Effect.void
        : Effect.fail(new Failure.Failed({ message: `${JSON.stringify(commit)} is not the name of a commit` })),
    { discard: true },
  )

// oxlint-disable-next-line ren/no-comments -- The length of a commit's name tells the hash of the repository.
export const formatOf = (repository: SessionFiles.Repository) =>
  (repository.head ?? repository.base ?? "").length === 64 ? ["--object-format=sha256"] : []

// oxlint-disable-next-line ren/no-comments -- git answers a question with "no" as exit code 1 and an empty stdout.
export const orNothing = Effect.catch((failure: Failure.Failed) =>
  failure.exitCode === 1 ? Effect.succeed("") : Effect.fail(failure),
)

export const linesOf = (output: string, separator = "\n") => output.split(separator).filter((line) => line !== "")

// oxlint-disable-next-line ren/no-comments -- The address that the repository had on a person's own computer. git does not read this setting.
export const ownUrlSetting = "remote.origin.ren-own-url"

const isAddress = (url: string) =>
  /^(?:https?|ssh|git):\/\/[^/]/iu.test(url)
    ? URL.canParse(url)
    : /^(?:[\w.-]+@)?[\w.-]+:(?!\/\/)/u.test(url) && withoutLogin(url) === url

// oxlint-disable-next-line ren/no-comments -- A path on this machine is no remote for another machine, and `ext::` runs a command.
export const isDownloadable = (url: string) => isAddress(url) && !url.startsWith("-") && !url.includes("::")

export const withoutLogin = (url: string) => {
  // oxlint-disable-next-line ren/no-comments -- `git@github.com:org/app.git`: the name before the @ is no secret, and ssh needs it.
  if (!/^[a-z]+:\/\//iu.test(url)) return url.replace(/^([^@:/]*):.*@(?=[^@]*:)/u, "$1@")
  const parsed = URL.parse(url)
  if (!parsed) return url.replace(/^([a-z]+:\/\/).*@/iu, "$1").replace(/\?.*$/u, "")
  parsed.password = ""
  parsed.search = ""
  parsed.hash = ""
  if (parsed.protocol !== "ssh:") parsed.username = ""
  return parsed.href
}

// oxlint-disable-next-line ren/no-comments -- A git that was killed leaves its lock files, and the next git refuses to work. Only one call works in a folder that arrives, so no lock there has an owner.
export const removeLocks = (directory: string) =>
  Failure.attempt(async () => {
    const gitDirectory = join(directory, ".git")
    const names = await readdir(gitDirectory, { recursive: true }).catch(() => [])
    await Promise.all(names.filter((name) => name.endsWith(".lock")).map((name) => rm(join(gitDirectory, name))))
  })

// oxlint-disable-next-line ren/no-comments -- Commands that need no network. A clone without all objects would fetch them, with the programs that its settings name.
export const offline = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" }

const ofLargeFiles = new Set(["git-lfs clean -- %f", "git-lfs clean %f", "git-lfs filter-process"])

// oxlint-disable-next-line ren/no-comments -- The settings of a repository can name programs that git then runs. Hooks in the settings run even when core.hooksPath has none. A filter with no program changes nothing.
export const readPrograms = (run: Run, at: Options) =>
  Effect.map(run(["config", "--null", "--list"], at), (output) => {
    const programs = linesOf(output, "\0").flatMap((entry) => {
      const key = entry.includes("\n") ? entry.slice(0, entry.indexOf("\n")) : entry
      const type = key.slice(0, key.indexOf("."))
      const setting = key.slice(key.lastIndexOf(".") + 1)
      const name = key.slice(type.length + 1, -setting.length - 1)
      return [{ type, setting, name, value: entry.slice(key.length + 1) }]
    })
    const filters = programs.filter((each) => each.type === "filter" && ["clean", "process"].includes(each.setting))
    const named = (each: { readonly name: string }) => each.name
    // oxlint-disable-next-line ren/no-comments -- An extension of Git LFS is a program too, which git-lfs runs itself.
    const isExtended = programs.some((each) => each.type === "lfs" && each.name.startsWith("extension."))
    const disabled = new Set(
      filters.filter((each) => each.name !== "lfs" || isExtended || !ofLargeFiles.has(each.value)).map(named),
    )
    const hooks = new Set(programs.filter((each) => each.type === "hook").map(named))
    return {
      disabledFilters: disabled,
      withoutHooks: [...hooks].map((name): Setting => ({ key: `hook.${name}.enabled`, value: "false" })),
      withoutFilters: [...disabled].flatMap((name): Array<Setting> => [
        { key: `filter.${name}.clean`, value: "" },
        { key: `filter.${name}.process`, value: "" },
        { key: `filter.${name}.required`, value: "false" },
      ]),
    }
  })
