export * as Stage from "./stage.js"

import { Sandbox, Template, defaultBuildLogger } from "e2b"
import { Bundle } from "@ren/schema/bundle"
import { BundleBuild } from "../machine/bundle.js"
import { Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const root = BundleBuild.root

// oxlint-disable-next-line ren/no-comments -- A deployment builds its own template: its own name, a bigger sandbox, and the full toolset its hands need. CPU and memory are fixed when E2B builds a template, so they are build options. The defaults are the development template.
const Options = Schema.Struct({
  E2B_TEMPLATE_NAME: Schema.optionalKey(Schema.String),
  E2B_TEMPLATE_CPU: Schema.optionalKey(Schema.NumberFromString),
  E2B_TEMPLATE_MEMORY_MB: Schema.optionalKey(Schema.NumberFromString),
  E2B_TEMPLATE_TOOLS: Schema.optionalKey(Schema.Literals(["base", "full"])),
  E2B_TEMPLATE_OWNER: Schema.optionalKey(Schema.String),
  E2B_TEMPLATE_EGRESS_CA: Schema.optionalKey(Schema.String).annotate({
    description:
      "The deployment’s egress CA (the file EGRESS_CA_FILE names). The image then trusts it already, so a machine that gets the same CA skips the system store update at its start. It is part of the template’s tag.",
  }),
  E2B_TEMPLATE_SEED: Schema.optionalKey(Schema.String).annotate({
    description:
      "A folder of Ren’s bundles (bun machine/bundle.ts <folder>). The image then holds every bundle in it, so a machine that runs the same versions downloads nothing. Their versions are part of the template’s tag, so a new bundle builds a new template.",
  }),
})

const options = Schema.decodeUnknownSync(Options)(Bun.env)

const name = options.E2B_TEMPLATE_NAME ?? "ren-brain-dev"

const owner = options.E2B_TEMPLATE_OWNER ?? "ren-v2-dev"

const size = { cpuCount: options.E2B_TEMPLATE_CPU ?? 2, memoryMB: options.E2B_TEMPLATE_MEMORY_MB ?? 2048 }

const dockerfiles =
  options.E2B_TEMPLATE_TOOLS === "full" ? ["e2b.Dockerfile", "e2b.tools.Dockerfile"] : ["e2b.Dockerfile"]

const Root = Schema.Struct({ packageManager: Schema.String })

// oxlint-disable-next-line ren/no-comments -- The image holds no Ren code, so the smoke run checks the system it gives: start.sh, start.js, Bun, and the seeded bundles.
const smoke = async (tag: string, seeded: ReadonlyArray<{ readonly kind: string; readonly tree: string }>) => {
  const sandbox = await Sandbox.create(tag, { metadata: { owner, smoke: "true" }, timeoutMs: 300_000 })
  const ready = [
    ...seeded.map((each) => ` && test -e /home/user/.ren/code/${each.kind}/${each.tree}/.ready`),
    ...(seeded.some((each) => each.kind === "brain") ? [" && test -e /home/user/.ren/brain.go.waiting"] : []),
  ].join("")
  const checked = await sandbox.commands
    .run(`test -x /opt/ren/start.sh && test -s /opt/ren/start.js && bun --version${ready}`, { timeoutMs: 60_000 })
    .then(
      (result) => result.exitCode === 0,
      () => false,
    )
  await sandbox.kill()
  return checked
}

// oxlint-disable-next-line ren/no-comments -- start.js is start.ts with everything it imports, in one file: the machine runs it before any of Ren's code is there.
export const startProgram = async () => {
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, "../machine/start.ts")], target: "bun" })
  const output = built.outputs.at(0)
  if (!built.success || !output) throw new AggregateError(built.logs, "start.ts did not build")
  return new Uint8Array(await output.arrayBuffer())
}

if (import.meta.main) {
  const context = await mkdtemp(join(tmpdir(), "ren-image-"))
  const start = await startProgram()
  const entries = [
    ...(await Promise.all(
      [...dockerfiles.map((file) => join(import.meta.dir, file)), join(import.meta.dir, "../machine/start.sh")].map(
        async (path) => ({ path: path.slice(root.length + 1), content: await Bun.file(path).bytes() }),
      ),
    )),
    { path: "start.js", content: start },
  ]
  const bun = Schema.decodeUnknownSync(Root)(await Bun.file(join(root, "package.json")).json()).packageManager.replace(
    /^bun@/,
    "",
  )
  const seed = options.E2B_TEMPLATE_SEED
  const bundles =
    seed === undefined
      ? []
      : Schema.decodeUnknownSync(Bundle.Manifest)(await Bun.file(join(seed, Bundle.manifestKey)).json()).bundles
  // oxlint-disable-next-line ren/no-comments -- The template seeds every bundle the folder holds, so a machine that runs the same versions downloads nothing. A source bundle needs the dependencies beside it, because its tree is a copy of them.
  const found =
    seed === undefined
      ? []
      : await Promise.all(
          bundles.map(async (bundle) => {
            const file = join(seed, Bundle.keyOf(bundle))
            return { bundle, file, isThere: await Bun.file(file).exists() }
          }),
        )
  const present = found.filter((each) => each.isThere)
  const seeded = present
    .filter((each) => each.bundle.kind === "dependencies" || present.some((one) => one.bundle.kind === "dependencies"))
    .map((each) => ({ kind: each.bundle.kind, file: each.file, tree: Bundle.treeOf(bundles, each.bundle.kind) }))
  const egressCa =
    options.E2B_TEMPLATE_EGRESS_CA === undefined ? undefined : await Bun.file(options.E2B_TEMPLATE_EGRESS_CA).bytes()
  const version = BundleBuild.hash([
    ...entries,
    ...(egressCa ? [{ path: "egress-ca", content: egressCa }] : []),
    { path: "bun", content: new TextEncoder().encode(bun) },
    { path: "size", content: new TextEncoder().encode(`${size.cpuCount}/${size.memoryMB}`) },
    ...seeded.map((each) => ({ path: `seed/${each.kind}`, content: new TextEncoder().encode(each.tree) })),
  ])
  const tag = `${name}:${version}`
  const dirty = (await Bun.$`git status --porcelain`.cwd(root).text()).trim().length > 0
  const tags = (await Template.exists(name)) ? await Template.getTags(name) : []
  if (tags.some((each) => each.tag === version)) {
    await rm(context, { recursive: true, force: true })
    process.stdout.write(`${tag} exists; nothing to build\n`)
    process.exit(0)
  }
  await Bun.write(join(context, "start.sh"), Bun.file(join(import.meta.dir, "../machine/start.sh")))
  await Bun.write(join(context, "start.js"), start)
  const parts = await Promise.all(dockerfiles.map((file) => Bun.file(join(import.meta.dir, file)).text()))
  // oxlint-disable-next-line ren/no-comments -- The dependencies unpack first, because each source bundle unpacks onto a hard-linked copy of them, as a machine's own unpack does. One copy of node_modules in the image, not three.
  const ordered = seeded.toSorted(
    (left, right) => Number(right.kind === "dependencies") - Number(left.kind === "dependencies"),
  )
  const dependenciesTree = Bundle.treeOf(bundles, "dependencies")
  const seededLines = [
    ...ordered.map((each) => `COPY ${each.kind}.tar.gz /tmp/${each.kind}.tar.gz`),
    ...ordered.map((each) => {
      const target = `/home/user/.ren/code/${each.kind}/${each.tree}`
      const base =
        each.kind === "dependencies"
          ? `mkdir -p ${target}`
          : `mkdir -p /home/user/.ren/code/${each.kind} && cp -al /home/user/.ren/code/dependencies/${dependenciesTree} ${target}`
      return `RUN ${base} && tar -xzf /tmp/${each.kind}.tar.gz -C ${target} && touch ${target}/.ready`
    }),
    ...(ordered.length > 0 ? ["RUN rm -f /tmp/*.tar.gz && chown -R user:user /home/user/.ren"] : []),
  ]
  await Promise.all(seeded.map((each) => Bun.write(join(context, `${each.kind}.tar.gz`), Bun.file(each.file))))
  if (egressCa) await Bun.write(join(context, "egress-ca.pem"), egressCa)
  const egressLines = egressCa
    ? [
        "COPY egress-ca.pem /usr/local/share/ca-certificates/ren-egress.crt",
        "RUN chmod 644 /usr/local/share/ca-certificates/ren-egress.crt && update-ca-certificates",
      ]
    : []
  const dockerfile = `${[`FROM oven/bun:${bun}`, ...parts, ...egressLines, ...seededLines].join("\n")}\n`
  await Template.build(
    Template({ fileContextPath: context })
      .fromDockerfile(dockerfile)
      .setStartCmd("/opt/ren/start.sh", "test -e /home/user/.ren/start.ready"),
    tag,
    { ...size, onBuildLogs: defaultBuildLogger() },
  )
  await rm(context, { recursive: true, force: true })
  if (!(await smoke(tag, seeded))) {
    process.stderr.write(`The smoke sandbox of ${tag} did not have start.sh, start.js and Bun; do not use this tag\n`)
    process.exit(1)
  }
  process.stdout.write(`E2B_TEMPLATE=${tag}${dirty ? " (built from a tree with uncommitted files)" : ""}\n`)
}
