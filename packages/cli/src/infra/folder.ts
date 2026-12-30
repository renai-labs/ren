export * as InfraFolder from "./folder.js"

import { Infra } from "@ren/schema/infra"
import { Template } from "@ren/schema/template"
import { Predicate, Result, Schema, SchemaAST, SchemaIssue } from "effect"
import { existsSync } from "node:fs"
import { lstat, mkdir, readdir, rm } from "node:fs/promises"
import { join, relative } from "node:path"
import { Output } from "../services/output.js"

export type Validated =
  | {
      readonly kind: "org"
      readonly spec: Infra.Spec
      readonly bindings?: Infra.Bindings
      readonly lock?: Infra.Lock
      readonly problems: []
    }
  | { readonly kind: "invalid"; readonly problems: ReadonlyArray<Output.Problem> }

const records = ["schedules", "webhooks", "channels"] as const

const either = (words: ReadonlyArray<string>, last: "and" | "or") =>
  [words.slice(0, -1).join(", "), words.at(-1)].filter(Boolean).join(` ${last} `)

const tagged = (members: ReadonlyArray<SchemaAST.AST>) => {
  const objects = members.filter(SchemaAST.isObjects)
  if (objects.length === 0 || objects.length !== members.length) return
  const tagOf = (member: SchemaAST.Objects, key: PropertyKey) =>
    member.propertySignatures
      .filter((field) => field.name === key)
      .flatMap((field) => (field.type._tag === "Literal" ? [String(field.type.literal)] : []))
  const key = objects
    .at(0)
    ?.propertySignatures.map((field) => field.name)
    .find((name) => objects.every((member) => tagOf(member, name).length > 0))
  return Predicate.isUndefined(key)
    ? undefined
    : `a map whose ${String(key)} is ${either([...new Set(objects.flatMap((member) => tagOf(member, key)))], "or")}`
}

const plain: Partial<Record<SchemaAST.AST["_tag"], string>> = {
  Boolean: "true or false",
  Number: "a number",
  String: "text",
  TemplateLiteral: "text",
  Null: "null",
  Arrays: "a list",
}

const expected = (ast: SchemaAST.AST): string | undefined => {
  const encoded = SchemaAST.toEncoded(ast)
  if (encoded._tag === "Literal") return String(encoded.literal)
  if (encoded._tag === "Suspend") return expected(encoded.thunk())
  if (encoded._tag === "Objects") {
    const required = encoded.propertySignatures
      .filter((field) => !SchemaAST.isOptional(field.type))
      .map((field) => String(field.name))
    return required.length > 0 ? `a map with ${either(required, "and")}` : "a map"
  }
  if (encoded._tag !== "Union") return plain[encoded._tag]
  const members = encoded.types.map(expected)
  return tagged(encoded.types) ?? (members.every(Predicate.isString) ? either([...new Set(members)], "or") : undefined)
}

const allowed = (ast: SchemaAST.AST) => {
  const found = Predicate.isString(ast.annotations?.["message"]) ? undefined : expected(ast)
  return found && `Use ${found}.`
}

const formatter = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) => {
    if (issue._tag === "InvalidType") return allowed(issue.ast) ?? SchemaIssue.defaultLeafHook(issue)
    if (issue._tag !== "UnexpectedKey") return SchemaIssue.defaultLeafHook(issue)
    const names = SchemaAST.isObjects(issue.ast) ? issue.ast.propertySignatures.map((field) => String(field.name)) : []
    return names.length > 0 ? `Unknown key. Use ${either(names, "or")}.` : "Unknown key."
  },
})

interface Found {
  readonly keys: Array<string>
  readonly message: string
  readonly isName?: boolean
}

const unnamed = (ast: SchemaAST.AST, key: PropertyKey) => {
  if (!SchemaAST.isObjects(ast) || !Predicate.isString(key)) return []
  return ast.indexSignatures.flatMap((index) => {
    const decoded = Schema.decodeUnknownResult(Schema.make<Schema.Codec<unknown>>(index.parameter))(key, {
      errors: "all",
    })
    return Result.isFailure(decoded) ? formatter(decoded.failure.issue).issues.map((found) => found.message) : []
  })
}

const flatten = (issue: SchemaIssue.Issue, path: ReadonlyArray<PropertyKey>): Array<Found> => {
  if (issue._tag === "Pointer") return flatten(issue.issue, [...path, ...issue.path])
  if (issue._tag === "Encoding") return flatten(issue.issue, path)
  if (issue._tag === "Composite") return issue.issues.flatMap((inner) => flatten(inner, path))
  if (issue._tag === "AnyOf" && issue.issues.length > 0)
    return issue.issues
      .map((inner) => flatten(inner, path))
      .reduce((closest, next) => (next.length < closest.length ? next : closest))
  const keys = path.map(String)
  if (issue._tag === "AnyOf") {
    const message = allowed(issue.ast)
    if (message) return [{ keys, message }]
  }
  if (issue._tag === "UnexpectedKey") {
    const rules = [...new Set(unnamed(issue.ast, path.at(-1) ?? ""))]
    if (rules.length > 0)
      return [{ keys, message: `“${keys.at(-1)}” is not a valid name. ${rules.join(" ")}`, isName: true }]
  }
  return formatter(issue).issues.map((formatted) => ({
    keys: [...path, ...(formatted.path ?? [])].map((segment) =>
      String(typeof segment === "object" ? segment.key : segment),
    ),
    message: formatted.message,
  }))
}

const children = (files: ReadonlyArray<string>, prefix: string) =>
  [
    ...new Set(
      files
        .filter((file) => file.startsWith(prefix) && file.slice(prefix.length).includes("/"))
        .map((file) => file.slice(prefix.length).split("/").at(0) ?? ""),
    ),
  ].toSorted()

const problem = (file: string, keys: ReadonlyArray<string>, message: string): Output.Problem =>
  keys.length > 0 ? { path: file, field: keys.join("."), message } : { path: file, message }

const isInstructions = (keys: ReadonlyArray<string>) => keys.at(0) === "settings" && keys.at(1) === "instructions"

type Place = readonly [file: string, keys: ReadonlyArray<string>]

const inApp = (app: string, rest: ReadonlyArray<string>): Place => {
  if (rest.at(0) === "skills" && rest.length >= 2) return [`${app}/skills/${rest.at(1)}`, rest.slice(2)]
  if (rest.at(0) === "mcps") return [`${app}/mcps.yaml`, rest.slice(1)]
  return [`${app}/app.yaml`, rest]
}

const inSpace = (space: string, rest: ReadonlyArray<string>): Place => {
  const kind = rest.at(0)
  if (kind === "agents" && rest.length >= 2) {
    const agent = `${space}/agents/${rest.at(1)}`
    return isInstructions(rest.slice(2)) ? [`${agent}/instructions.md`, []] : [`${agent}/agent.yaml`, rest.slice(2)]
  }
  if (kind === "apps" && rest.length >= 2) return inApp(`${space}/apps/${rest.at(1)}`, rest.slice(2))
  if (kind === "memory") return [[`${space}/memory`, ...rest.slice(1, 2)].join("/"), []]
  if (records.some((record) => record === kind)) return [`${space}/${kind}.yaml`, rest.slice(1)]
  if (isInstructions(rest)) return [`${space}/instructions.md`, []]
  return [`${space}/space.yaml`, rest]
}

const locate = (keys: ReadonlyArray<string>): Place => {
  if (keys.at(0) === "org") return isInstructions(keys.slice(1)) ? ["instructions.md", []] : ["org.yaml", keys.slice(1)]
  if (keys.at(0) === "memory") return [["memory", ...keys.slice(1, 2)].join("/"), []]
  if (keys.at(0) === "machines") return [machinesFile, keys.slice(1)]
  if (keys.at(0) !== "spaces" || keys.length < 2) return [".", keys]
  return inSpace(`spaces/${keys.at(1)}`, keys.slice(2))
}

const place = (found: Found, files: ReadonlyArray<string>): Place => {
  const folder = found.keys.join("/")
  return found.isName && files.some((file) => file.startsWith(`${folder}/`)) ? [folder, []] : locate(found.keys)
}

const list = async (root: string) =>
  existsSync(root) ? (await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: root, onlyFiles: true }))).toSorted() : []

const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u

const lockFile = "ren.lock"

const machinesFile = Infra.renamed["environments.yaml"]

export const lock = async (
  root: string,
): Promise<{ readonly lock?: Infra.Lock; readonly problems: Array<Output.Problem> }> => {
  const file = Bun.file(join(root, lockFile))
  if (!(await file.exists())) return { problems: [] }
  const content = await file.text()
  const decoded = Result.try(() => Bun.YAML.parse(content)).pipe(
    Result.flatMap((parsed) => Schema.decodeUnknownResult(Infra.Lock)(parsed)),
  )
  if (
    Result.isSuccess(decoded) &&
    Object.keys(decoded.success.resources).some((path) => path.startsWith("environments/"))
  )
    return { problems: [{ path: lockFile, message: `Its environments/ paths are now machines/. ${Infra.pullAgain}` }] }
  return Result.isSuccess(decoded)
    ? { lock: decoded.success, problems: [] }
    : {
        problems: [
          { path: lockFile, message: "Ren did not write this lock. Restore it from git, or pull into a new folder." },
        ],
      }
}

const reader = (root: string, files: ReadonlyArray<string>, problems: Array<Output.Problem>) => {
  const present = new Set(files)

  const text = (file: string) => Bun.file(join(root, file)).text()

  const yaml = async (file: string): Promise<unknown> => {
    if (!present.has(file)) return undefined
    const content = await text(file)
    return Result.try({ try: () => Bun.YAML.parse(content), catch: (error) => error }).pipe(
      Result.match({
        onSuccess: (value) => value,
        onFailure: (error) => {
          problems.push({ path: file, message: `Invalid YAML: ${String(error)}` })
          return
        },
      }),
    )
  }

  const markdown = async (file: string) =>
    present.has(file) ? (await text(file)).replace(/\n$/u, "") || undefined : undefined

  const settled = async (folder: string, file: string) => {
    const value = (await yaml(`${folder}${file}`)) ?? {}
    const instructions = await markdown(`${folder}instructions.md`)
    if (!instructions || !Predicate.isObject(value)) return value
    const settings = value["settings"] ?? {}
    if (!Predicate.isObject(settings)) return value
    if ("instructions" in settings)
      problems.push({ path: folder.slice(0, -1) || ".", message: "Put the instructions in instructions.md only." })
    return { ...value, settings: { ...settings, instructions } }
  }

  const textFiles = async (folder: string, noun: string, skip?: string) => {
    const contents = await Promise.all(
      files
        .filter((file) => file.startsWith(folder) && file !== `${folder}${skip}`)
        .map(async (file) => ({ file, bytes: await Bun.file(join(root, file)).bytes() })),
    )
    problems.push(
      ...contents
        .filter((content) => content.bytes.includes(0))
        .map((content) => ({ path: content.file, message: `${noun} holds text files only.` })),
    )
    return Object.fromEntries(
      contents
        .filter((content) => !content.bytes.includes(0))
        .map((content) => [content.file.slice(folder.length), new TextDecoder().decode(content.bytes)]),
    )
  }

  const skill = async (folder: string, slug: string) => {
    if (present.has(`${folder}skill.yaml`)) {
      if (present.has(`${folder}SKILL.md`))
        problems.push({ path: folder.slice(0, -1), message: "Use SKILL.md or skill.yaml, not both." })
      const upstream = await yaml(`${folder}skill.yaml`)
      return Predicate.isObject(upstream) ? { type: "upstream", ...upstream } : upstream
    }
    if (!present.has(`${folder}SKILL.md`)) {
      problems.push({ path: folder.slice(0, -1), message: "A skill folder needs SKILL.md or skill.yaml." })
      return
    }
    const others = await textFiles(folder, "A skill", "SKILL.md")
    const match = frontmatter.exec(await text(`${folder}SKILL.md`))
    const header = Result.try(() => Bun.YAML.parse(match?.at(1) ?? "")).pipe(Result.getOrUndefined)
    const data = Predicate.isObject(header) ? header : {}
    if (data["name"] !== slug)
      problems.push({
        path: `${folder}SKILL.md`,
        field: "name",
        message: `The name “${String(data["name"])}” must be the folder name, ${slug}.`,
      })
    const metadata = data["metadata"]
    return {
      type: "content",
      description: data["description"],
      ...(Predicate.isObject(metadata) && "requiredCredentials" in metadata
        ? { requiredCredentials: metadata["requiredCredentials"] }
        : {}),
      instructions: match?.at(2) ?? "",
      files: others,
    }
  }

  const entries = async <A>(names: ReadonlyArray<string>, read: (name: string) => Promise<A>) =>
    Object.fromEntries(
      (await Promise.all(names.map(async (name) => [name, await read(name)] as const))).filter(
        ([, value]) => !Predicate.isUndefined(value),
      ),
    )

  const app = async (folder: string) => {
    const value = (await yaml(`${folder}app.yaml`)) ?? {}
    if (!Predicate.isObject(value)) return value
    if ("renamedFrom" in value)
      problems.push(problem(`${folder}app.yaml`, ["renamedFrom"], "Ren cannot rename an app."))
    const mcps = await yaml(`${folder}mcps.yaml`)
    return {
      ...value,
      ...(!Predicate.isUndefined(mcps) && { mcps }),
      skills: await entries(children(files, `${folder}skills/`), (slug) => skill(`${folder}skills/${slug}/`, slug)),
    }
  }

  const space = async (folder: string, options?: { template: boolean }) => {
    const value = await settled(folder, "space.yaml")
    if (!Predicate.isObject(value)) return value
    if (options?.template) {
      for (const key of ["apps", "agents", "memory", ...records]) {
        if (key in value)
          problems.push({ path: "space.yaml", field: key, message: "Do not embed this section in space.yaml." })
      }
    }
    const owned = await Promise.all(records.map(async (kind) => [kind, await yaml(`${folder}${kind}.yaml`)] as const))
    return {
      ...value,
      ...Object.fromEntries(owned.filter(([, value]) => !Predicate.isUndefined(value))),
      agents: await entries(children(files, `${folder}agents/`), (name) =>
        settled(`${folder}agents/${name}/`, "agent.yaml"),
      ),
      apps: await entries(children(files, `${folder}apps/`), (slug) => app(`${folder}apps/${slug}/`)),
      memory: await textFiles(`${folder}memory/`, "A memory"),
    }
  }

  return { present, space, yaml, settled, entries, textFiles }
}

export const template = async (
  root: string,
): Promise<
  | { readonly kind: "template"; readonly fragment: Template.Fragment; readonly problems: [] }
  | { readonly kind: "invalid"; readonly problems: ReadonlyArray<Output.Problem> }
> => {
  const problems: Array<Output.Problem> = []
  if (!(await lstat(root).catch(() => undefined))?.isDirectory())
    return { kind: "invalid", problems: [{ path: ".", message: "Expected a template space folder." }] }
  const entries = await readdir(root, { withFileTypes: true, recursive: true })
  const files = entries.flatMap((entry) => {
    const file = relative(root, join(entry.parentPath, entry.name))
    if (
      entry.isDirectory() &&
      /^(agents(?:\/[a-z0-9-]+)?|memory(?:\/[^/]+)*|apps(?:\/[a-z0-9-]+(?:\/skills(?:\/[a-z0-9-]+(?:\/[^/]+)*)?)?)?)$/.test(
        file,
      )
    )
      return []
    if (
      !entry.isFile() ||
      !/^(space\.yaml|instructions\.md|(?:channels|schedules|webhooks)\.yaml|agents\/[a-z0-9-]+\/(?:instructions\.md|agent\.yaml)|memory\/.+\.md|apps\/[a-z0-9-]+\/(?:app\.yaml|skills\/[a-z0-9-]+\/.+))$/.test(
        file,
      )
    ) {
      problems.push({
        path: file,
        message: "Unsupported template entry. Use native space files and apps that hold only skills.",
      })
      return []
    }
    return [file]
  })
  if (!files.length && !problems.length) problems.push({ path: ".", message: "The template folder is empty." })
  if (problems.length) return { kind: "invalid", problems }
  const value = await reader(root, files, problems).space("", { template: true })
  const decoded = Schema.decodeUnknownResult(Template.Fragment)(value, { errors: "all", onExcessProperty: "error" })
  if (Result.isFailure(decoded))
    return {
      kind: "invalid",
      problems: [
        ...problems,
        ...flatten(decoded.failure.issue, []).map((found) => problem(".", found.keys, found.message)),
      ],
    }
  return problems.length ? { kind: "invalid", problems } : { kind: "template", fragment: decoded.success, problems: [] }
}

export const validate = async (root: string): Promise<Validated> => {
  const files = await list(root)
  const problems: Array<Output.Problem> = []
  const read = reader(root, files, problems)
  if (!read.present.has("org.yaml"))
    return {
      kind: "invalid",
      problems: [
        read.present.has("space.yaml")
          ? { path: "space.yaml", message: "Personal spaces can’t be in a folder yet." }
          : { path: ".", message: "No Ren folder here: it needs org.yaml." },
      ],
    }

  const machines = await read.yaml(machinesFile)
  problems.push(
    ...files
      .filter((file) => file === "environments.yaml")
      .map((file) => ({ path: file, message: `This is now ${machinesFile}. ${Infra.pullAgain}` })),
  )
  const input = {
    org: await read.settled("", "org.yaml"),
    memory: await read.textFiles("memory/", "A memory"),
    ...(!Predicate.isUndefined(machines) && { machines }),
    spaces: await read.entries(children(files, "spaces/"), (slug) => read.space(`spaces/${slug}/`)),
  }
  const deploy = await read.yaml("deploy.yaml")
  problems.push(
    ...Object.entries(fields(fields(deploy)["spaces"]))
      .filter(([, space]) => "timezone" in fields(space))
      .map(([slug]) =>
        problem("deploy.yaml", ["spaces", slug, "timezone"], "A space has no time zone. Each schedule has its own."),
      ),
  )
  const options = { errors: "all", onExcessProperty: "error" } as const
  const spec = Schema.decodeUnknownResult(Infra.Spec)(input, options)
  const bindings = Predicate.isUndefined(deploy)
    ? undefined
    : Schema.decodeUnknownResult(Infra.Bindings)(deploy, options)
  const issues = (result: Result.Result<unknown, Schema.SchemaError> | undefined) =>
    result && Result.isFailure(result) ? flatten(result.failure.issue, []) : []
  const named = new Set(problems.flatMap((found) => (found.field ? [`${found.path}: ${found.field}`] : [])))
  const locked = await lock(root)
  const all = [
    ...problems,
    ...locked.problems,
    ...[
      ...issues(spec).map((issue) => problem(...place(issue, files), issue.message)),
      ...issues(bindings).map((issue) => problem("deploy.yaml", issue.keys, issue.message)),
      ...Result.all([spec, bindings ?? Result.fail(undefined)]).pipe(
        Result.map(([declared, bound]) =>
          Infra.bindingIssues(declared, bound).map((found) => problem("deploy.yaml", found.path, found.issue)),
        ),
        Result.getOrElse(() => []),
      ),
    ].filter((found) => !named.has(`${found.path}: ${found.field}`)),
  ].toSorted((left, right) => Output.formatProblem(left).localeCompare(Output.formatProblem(right)))
  if (all.length > 0 || Result.isFailure(spec) || (bindings && Result.isFailure(bindings)))
    return { kind: "invalid", problems: all }
  return {
    kind: "org",
    spec: spec.success,
    ...(bindings ? { bindings: bindings.success } : {}),
    ...(locked.lock ? { lock: locked.lock } : {}),
    problems: [],
  }
}

const dump = (value: unknown) => `${Bun.YAML.stringify(value, null, 2).replaceAll(/ +$/gmu, "")}\n`

export const writeLock = (root: string, value: Infra.Lock) =>
  Bun.write(join(root, lockFile), dump(Schema.encodeSync(Infra.Lock)(value)))

const compact = (settings: (typeof Infra.Pulled.Encoded)["spec"]["org"]["settings"]) => {
  const kept = Object.entries(settings).filter(
    ([key, value]) => key !== "instructions" && !(Array.isArray(value) && value.length === 0),
  )
  return kept.length > 0 ? { settings: Object.fromEntries(kept) } : {}
}

type PulledSpace = (typeof Infra.Pulled.Encoded)["spec"]["spaces"][string]

type PulledApp = PulledSpace["apps"][string]

const nonEmpty = <A>(key: string, values: ReadonlyArray<A> | undefined) =>
  values && values.length > 0 ? { [key]: values } : {}

const record = async (path: string, value: Record<string, unknown>) =>
  Object.keys(value).length > 0 ? Bun.write(path, dump(value)) : rm(path, { force: true })

type PulledSkill = PulledApp["skills"][string]

const writeSkill = async (folder: string, slug: string, skill: PulledSkill) => {
  const existing = await list(folder)
  if (skill.type === "upstream") {
    await Promise.all(existing.map((file) => rm(join(folder, file), { force: true })))
    await Bun.write(
      join(folder, "skill.yaml"),
      dump({ ...nonEmpty("requiredCredentials", skill.requiredCredentials), upstream: skill.upstream }),
    )
    return
  }
  const previous = existing.includes("SKILL.md")
    ? frontmatter.exec(await Bun.file(join(folder, "SKILL.md")).text())
    : null
  const parsed = Result.try(() => Bun.YAML.parse(previous?.at(1) ?? "")).pipe(Result.getOrUndefined)
  const header = Predicate.isObject(parsed) ? parsed : {}
  const metadata = Predicate.isObject(header["metadata"]) ? header["metadata"] : {}
  const kept = Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "requiredCredentials"))
  const merged = { ...kept, ...nonEmpty("requiredCredentials", skill.requiredCredentials) }
  const files = skill.files ?? {}
  await Promise.all(
    existing
      .filter((file) => file !== "SKILL.md" && !(file in files))
      .map((file) => rm(join(folder, file), { force: true })),
  )
  await Promise.all([
    Bun.write(
      join(folder, "SKILL.md"),
      `---\n${dump({ ...header, name: slug, description: skill.description, ...(Object.keys(merged).length > 0 ? { metadata: merged } : {}) })}---\n${skill.instructions}`,
    ),
    ...Object.entries(files).map(([file, content]) => Bun.write(join(folder, file), content)),
  ])
}

const writeApp = async (folder: string, app: PulledApp) => {
  const skills = Object.entries(app.skills)
  const existing = children(await list(folder), "skills/")
  await Promise.all(
    existing
      .filter((slug) => !(slug in app.skills))
      .map((slug) => rm(join(folder, "skills", slug), { recursive: true, force: true })),
  )
  await Promise.all([
    Bun.write(
      join(folder, "app.yaml"),
      dump({
        name: app.name,
        description: app.description,
        ...(app.icon && { icon: app.icon }),
        ...nonEmpty("requiredCredentials", app.requiredCredentials),
        ...(app.environment && { environment: app.environment }),
        ...nonEmpty("dependsOn", app.dependsOn),
        ...(app.webhooks && Object.keys(app.webhooks).length > 0 && { webhooks: app.webhooks }),
      }),
    ),
    record(join(folder, "mcps.yaml"), app.mcps),
    ...skills.map(([slug, skill]) => writeSkill(join(folder, "skills", slug), slug, skill)),
  ])
}

const fields = (value: unknown): Record<string, unknown> => (Predicate.isObject(value) ? { ...value } : {})

const usesOf = (base: Record<string, unknown>, agents: ReadonlyArray<string>) => {
  const uses = fields(base["uses"])
  return agents.length > 0 || "apps" in uses ? { uses: { ...uses, agents } } : {}
}

const parsed = async (path: string) => {
  const file = Bun.file(path)
  if (!(await file.exists())) return {}
  const content = await file.text()
  return fields(Result.try(() => Bun.YAML.parse(content)).pipe(Result.getOrUndefined))
}

const without = (value: Record<string, unknown>, keys: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))

const filled = (value: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(value).filter(
      ([, entry]) => !Predicate.isUndefined(entry) && !(Predicate.isObject(entry) && Object.keys(entry).length === 0),
    ),
  )

const replaced = (
  current: Readonly<Record<string, unknown>>,
  names: ReadonlyArray<string>,
  value: (name: string) => unknown,
) =>
  Object.fromEntries(
    [...new Set([...Object.keys(current), ...names])].flatMap((name) => {
      const next = names.includes(name) ? value(name) : current[name]
      return Predicate.isUndefined(next) ? [] : [[name, next]]
    }),
  )

const relisted = (before: unknown, names: ReadonlyArray<string>, listed: (name: string) => boolean) => [
  ...(Array.isArray(before) ? before.filter(Predicate.isString) : []).filter((name) => !names.includes(name)),
  ...names.filter(listed),
]

// oxlint-disable-next-line ren/no-comments -- A default device is in deploy.yaml and wins there, so space.yaml keeps the hand that it had.
const spaceFile = (
  current: Record<string, unknown>,
  space: PulledSpace,
  options: { readonly isHandBound: boolean },
): Record<string, unknown> => ({
  ...without(current, ["name", "description", "brainScope", "brain", "hand", "settings", "factory"]),
  name: space.name,
  ...(Predicate.isString(space.description) && { description: space.description }),
  ...filled({
    brainScope: space.brainScope,
    brain: space.brain,
    hand: options.isHandBound ? current["hand"] : space.hand,
  }),
  ...compact(space.settings),
  ...(space.factory && { factory: space.factory }),
})

// oxlint-disable-next-line ren/no-comments -- The spaces whose default device pull writes or takes away. It is part of the space's resource, but deploy.yaml holds it.
const boundHands = (
  writes: ReadonlySet<string>,
  deploy: Record<string, unknown>,
  pulled: typeof Infra.Pulled.Encoded,
) =>
  [...writes].flatMap((path) => {
    const slug = /^spaces\/([^/]+)$/u.exec(path)?.at(1)
    if (!slug) return []
    return "hand" in fields(fields(deploy["spaces"])[slug]) || pulled.bindings.spaces[slug]?.hand ? [slug] : []
  })

export const write = async (root: string, pulled: typeof Infra.Pulled.Encoded) => {
  await mkdir(root, { recursive: true })
  const writes = new Set(pulled.write)
  const removes = new Set(pulled.remove)
  const paths = [...writes, ...removes]
  const under = (prefix: string) =>
    paths.flatMap((path) => (path.startsWith(prefix) ? [path.slice(prefix.length)] : [])).toSorted()
  const instructions = async (folder: string, text: string | undefined) => {
    const path = join(root, folder, "instructions.md")
    if (text) await Bun.write(path, `${text}\n`)
    else await rm(path, { force: true })
  }
  const memory = (folder: string, files: Readonly<Record<string, string>> | undefined) =>
    Promise.all(
      under(`${folder}memory/`).map((name) => {
        const content = writes.has(`${folder}memory/${name}`) ? files?.[name] : undefined
        const path = join(root, folder, "memory", name)
        return Predicate.isString(content) ? Bun.write(path, content) : rm(path, { force: true })
      }),
    )
  await memory("", pulled.spec.memory)

  const machines = under("machines/")
  if (machines.length > 0) {
    const file = join(root, machinesFile)
    await record(
      file,
      replaced(await parsed(file), machines, (name) =>
        writes.has(`machines/${name}`) ? pulled.spec.machines[name] : undefined,
      ),
    )
  }

  if (writes.has("org")) {
    const org = compact(pulled.spec.org.settings)
    await Bun.write(join(root, "org.yaml"), org.settings ? dump(org) : "settings: {}\n")
    await instructions("", pulled.spec.org.settings.instructions)
  }

  const deploy = join(root, "deploy.yaml")
  const bound = await parsed(deploy)
  const bindings = under("deploy.yaml/spaces/")
  const catalogue = under("deploy.yaml/profiles/")
  const handBindings = boundHands(writes, bound, pulled)
  const channelBindings = paths.filter((path) => /^spaces\/[^/]+\/channels\//u.test(path))
  if (
    !(await Bun.file(deploy).exists()) ||
    [bindings, catalogue, channelBindings, handBindings].some((found) => found.length > 0) ||
    bound["organization"] !== pulled.bindings.organization
  ) {
    const spaces = fields(bound["spaces"])
    const slugs = [
      ...new Set([
        ...bindings.map((path) => path.split("/").at(0) ?? ""),
        ...channelBindings.map((path) => path.split("/").at(1) ?? ""),
        ...handBindings,
      ]),
    ]
    const written = Object.fromEntries(
      [...new Set([...Object.keys(spaces), ...slugs])].flatMap((slug) => {
        if (!slugs.includes(slug)) return [[slug, spaces[slug]]]
        const space = fields(spaces[slug])
        const prefix = `spaces/${slug}/channels/`
        const channels = replaced(
          fields(space["channels"]),
          channelBindings.flatMap((path) => (path.startsWith(prefix) ? [path.slice(prefix.length)] : [])),
          (name) => (writes.has(`${prefix}${name}`) ? pulled.bindings.spaces[slug]?.channels?.[name] : undefined),
        )
        const listed = bindings.flatMap((path) =>
          path.startsWith(`${slug}/profiles/`) ? [path.slice(`${slug}/profiles/`.length)] : [],
        )
        const current = fields(space["profiles"])
        const profiles = replaced(current, [...new Set(listed.map((path) => path.split("/").at(0) ?? ""))], (app) => {
          const kept = relisted(
            current[app],
            listed.flatMap((path) => (path.startsWith(`${app}/`) ? [path.slice(app.length + 1)] : [])),
            (name) => writes.has(`deploy.yaml/spaces/${slug}/profiles/${app}/${name}`),
          )
          return kept.length > 0 ? kept : undefined
        })
        const hand = handBindings.includes(slug) ? pulled.bindings.spaces[slug]?.hand : space["hand"]
        const kept = filled({ ...space, channels, profiles, hand })
        return Object.keys(kept).length > 0 ? [[slug, kept]] : []
      }),
    )
    const declared = fields(bound["profiles"])
    const profiles = replaced(declared, [...new Set(catalogue.map((path) => path.split("/").at(0) ?? ""))], (app) =>
      filled(
        replaced(
          fields(declared[app]),
          catalogue.flatMap((path) => (path.startsWith(`${app}/`) ? [path.slice(app.length + 1)] : [])),
          (slug) =>
            writes.has(`deploy.yaml/profiles/${app}/${slug}`) ? pulled.bindings.profiles[app]?.[slug] : undefined,
        ),
      ),
    )
    await Bun.write(
      deploy,
      dump(
        filled({
          ...without(bound, ["profiles", "spaces"]),
          organization: pulled.bindings.organization,
          profiles: filled(profiles),
          spaces: written,
        }),
      ),
    )
  }

  const slugs = [...new Set(under("spaces/").map((path) => path.split("/").at(0) ?? ""))]
  await Promise.all(
    slugs.map(async (slug) => {
      const folder = `spaces/${slug}`
      if (removes.has(folder)) return rm(join(root, folder), { recursive: true, force: true })
      const space = pulled.spec.spaces[slug]
      const own = under(`${folder}/`)
      const named = (kind: string) =>
        own.flatMap((path) => (path.startsWith(`${kind}/`) ? [path.slice(kind.length + 1)] : []))
      const uses = named("uses/agents")
      if (writes.has(folder) || uses.length > 0) {
        const file = join(root, folder, "space.yaml")
        const current = await parsed(file)
        const base =
          writes.has(folder) && space
            ? spaceFile(current, space, { isHandBound: Boolean(pulled.bindings.spaces[slug]?.hand) })
            : current
        const listed = relisted(fields(base["uses"])["agents"], uses, (name) =>
          writes.has(`${folder}/uses/agents/${name}`),
        )
        await Bun.write(
          file,
          dump({
            ...without(base, ["uses"]),
            ...usesOf(base, listed),
          }),
        )
        if (writes.has(folder)) await instructions(folder, space?.settings.instructions)
      }
      const records = (["schedules", "webhooks", "channels"] as const).map(async (kind) => {
        const names = named(kind)
        if (names.length === 0) return
        const file = join(root, folder, `${kind}.yaml`)
        const entries: Record<string, unknown> = space?.[kind] ?? {}
        await record(
          file,
          replaced(await parsed(file), names, (name) =>
            writes.has(`${folder}/${kind}/${name}`) ? entries[name] : undefined,
          ),
        )
      })
      const agents = named("agents").map(async (name) => {
        const at = `${folder}/agents/${name}`
        const agent = space?.agents[name]
        if (!writes.has(at) || !agent) return rm(join(root, at), { recursive: true, force: true })
        const file = join(root, at, "agent.yaml")
        await Bun.write(
          file,
          dump({
            ...without(await parsed(file), ["description", "isSubagent", "settings"]),
            ...(Predicate.isString(agent.description) && { description: agent.description }),
            ...(agent.isSubagent && { isSubagent: true }),
            ...(agent.settings && compact(agent.settings)),
          }),
        )
        await instructions(at, agent.settings?.instructions)
      })
      const apps = named("apps").map((name) => {
        const at = join(root, folder, "apps", name)
        const app = space?.apps[name]
        return writes.has(`${folder}/apps/${name}`) && app
          ? writeApp(at, app)
          : rm(at, { recursive: true, force: true })
      })
      await Promise.all([...records, ...agents, ...apps, memory(`${folder}/`, space?.memory)])
    }),
  )
}
