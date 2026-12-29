export * as Stage from "./stage.js"

import { Sandbox, Template, defaultBuildLogger } from "e2b"
import { Bundle } from "@ren/schema/bundle"
import { BundleBuild } from "../machine/bundle.js"
import { Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const Tools = Schema.Literals(["base", "full"])

// oxlint-disable-next-line ren/no-comments -- A deployment builds its own template: its own name, a bigger sandbox, and the full toolset its hands need. CPU and memory are fixed when E2B builds a template, so they are build options. The defaults are the development template.
const Options = Schema.Struct({
  E2B_TEMPLATE_NAME: Schema.optionalKey(Schema.String),
  E2B_TEMPLATE_CPU: Schema.optionalKey(Schema.NumberFromString),
  E2B_TEMPLATE_MEMORY_MB: Schema.optionalKey(Schema.NumberFromString),
  E2B_TEMPLATE_TOOLS: Schema.optionalKey(Tools),
  E2B_TEMPLATE_OWNER: Schema.optionalKey(Schema.String),
  E2B_TEMPLATE_SEED: Schema.optionalKey(Schema.String).annotate({
    description:
      "A folder of bundles already built by machine/bundle.ts. The image holds a copy of the big ones, so a new machine downloads only what changed since. The copy is not part of the template’s tag.",
  }),
})

const Root = Schema.Struct({ packageManager: Schema.String })

const machine = "packages/brain/machine"

export interface Setup {
  readonly tools: typeof Tools.Type
  readonly size: { readonly cpuCount: number; readonly memoryMB: number }
}

// oxlint-disable-next-line ren/no-comments -- What the image is made of, without the copy of the bundles. A new version replaces every machine at its next wake, so nothing that a machine downloads belongs here.
export const imageOf = async (repository: string, setup: Setup) => {
  const files = setup.tools === "full" ? ["e2b.Dockerfile", "e2b.tools.Dockerfile"] : ["e2b.Dockerfile"]
  const read = async (path: string) => ({ path, content: await Bun.file(join(repository, path)).bytes() })
  const dockerfiles = await Promise.all(files.map((file) => read(`packages/brain/e2b/${file}`)))
  const start = await read(`${machine}/start.sh`)
  const bun = Schema.decodeUnknownSync(Root)(
    await Bun.file(join(repository, "package.json")).json(),
  ).packageManager.replace(/^bun@/u, "")
  const encoder = new TextEncoder()
  return {
    dockerfile: [`FROM oven/bun:${bun}`, ...dockerfiles.map((file) => new TextDecoder().decode(file.content))].join(
      "\n",
    ),
    start: start.content,
    version: BundleBuild.hash([
      ...dockerfiles,
      start,
      { path: "bun", content: encoder.encode(bun) },
      { path: "size", content: encoder.encode(`${setup.size.cpuCount}/${setup.size.memoryMB}`) },
    ]),
  }
}

const copied: ReadonlySet<Bundle.Kind> = new Set(["starter", "dependencies", "claude"])

const code = "/home/user/.ren/code"

// oxlint-disable-next-line ren/no-comments -- A tag can outlive a failed smoke run. Recheck its own copies, which can be older than the downloads we are publishing.
export const seedChecks = [
  ...Array.from(copied, (kind) => `test -f ${kind}/*/.ready`),
  "test -s starter/*/start.js",
  "test -x starter/*/iron-proxy",
  "test -d dependencies/*/node_modules",
  "test -x claude/*/claude",
].join(" && ")

const smoke = async (tag: string, owner: string, seed: string | undefined) => {
  const sandbox = await Sandbox.create(tag, { metadata: { owner, smoke: "true" }, timeoutMs: 300_000 })
  const checks = ["test -x /opt/ren/start.sh", "bun --version"]
  if (seed !== undefined) checks.push(`cd ${code}`, seedChecks)
  const checked = await sandbox.commands.run(checks.join(" && "), { timeoutMs: 60_000 }).then(
    (result) => result.exitCode === 0,
    () => false,
  )
  await sandbox.kill()
  return checked
}

if (import.meta.main) {
  const root = BundleBuild.root
  const options = Schema.decodeUnknownSync(Options)(Bun.env)
  const name = options.E2B_TEMPLATE_NAME ?? "ren-brain-dev"
  const size = { cpuCount: options.E2B_TEMPLATE_CPU ?? 2, memoryMB: options.E2B_TEMPLATE_MEMORY_MB ?? 2048 }
  const image = await imageOf(root, { tools: options.E2B_TEMPLATE_TOOLS ?? "base", size })
  const tag = `${name}:${image.version}`
  const tags = (await Template.exists(name)) ? await Template.getTags(name) : []
  const seed = options.E2B_TEMPLATE_SEED
  const exists = tags.some((each) => each.tag === image.version)
  if (!exists) {
    const dirty = (await Bun.$`git status --porcelain`.cwd(root).text()).trim().length > 0
    const context = await mkdtemp(join(tmpdir(), "ren-image-"))
    await Bun.write(join(context, "start.sh"), image.start)
    const parts =
      seed === undefined
        ? []
        : Schema.decodeUnknownSync(Bundle.Manifest)(
            await Bun.file(join(seed, Bundle.manifestKey)).json(),
          ).parts.flatMap((part) =>
            copied.has(part.kind)
              ? [
                  {
                    archive: `${part.kind}.tar.gz`,
                    sha256: part.sha256,
                    file: join(seed, Bundle.keyOf(part)),
                    folder: `${code}/${part.kind}/${part.version}`,
                  },
                ]
              : [],
          )
    await Promise.all(parts.map((part) => Bun.write(join(context, part.archive), Bun.file(part.file))))
    const copies = parts.flatMap((part) => [
      `COPY ${part.archive} /tmp/${part.archive}`,
      `RUN echo '${part.sha256}  /tmp/${part.archive}' | sha256sum -c - && mkdir -p ${part.folder} && tar -xzf /tmp/${part.archive} -C ${part.folder} && touch ${part.folder}/.ready && rm /tmp/${part.archive} && chown -R user:user /home/user/.ren`,
    ])
    await Template.build(
      Template({ fileContextPath: context })
        .fromDockerfile(`${[image.dockerfile, ...copies].join("\n")}\n`)
        .setStartCmd("/opt/ren/start.sh", "pgrep -f /opt/ren/start.sh"),
      tag,
      { ...size, onBuildLogs: defaultBuildLogger() },
    )
    await rm(context, { recursive: true, force: true })
    if (dirty) process.stderr.write(`${tag} was built from a tree with uncommitted files\n`)
  }
  if (!(await smoke(tag, options.E2B_TEMPLATE_OWNER ?? "ren-v2-dev", seed))) {
    process.stderr.write(`The smoke sandbox of ${tag} did not have start.sh, Bun and the copies; do not use this tag\n`)
    process.exit(1)
  }
  process.stdout.write(`E2B_TEMPLATE=${tag}\n`)
}
