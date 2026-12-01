export * as MachineImage from "./image.js"

import { Bundle } from "@ren/schema/bundle"
import { Schema, Struct } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Stage } from "../e2b/stage.js"
import { BundleBuild } from "./bundle.js"

const Root = Schema.Struct({ packageManager: Schema.String })

const bundlesFolder = "/tmp/bundles"

// oxlint-disable-next-line ren/no-comments -- Ren's machine image for the Docker sandbox provider: E2B's system (e2b.Dockerfile, start.sh, start.js) with Ren's code in it, for the CPU of the Docker that builds it. start.js unpacks the bundles at build as it does on a machine, so a container needs no bucket.
export const build = async (options: { readonly name: string }) => {
  const architecture = (await Bun.$`docker info --format {{.Architecture}}`.text()).trim()
  const cpu = architecture === "aarch64" || architecture === "arm64" ? "arm64" : "x64"
  const context = await mkdtemp(join(tmpdir(), "ren-machine-"))
  const manifest = await BundleBuild.build(BundleBuild.root, join(context, "bundles"), { cpu })
  const downloads = Schema.encodeSync(Bundle.Downloads)(
    manifest.bundles.map((bundle) =>
      Struct.assign(bundle, {
        url: `file://${bundlesFolder}/${Bundle.keyOf(bundle)}`,
        tree: Bundle.treeOf(manifest.bundles, bundle.kind),
      }),
    ),
  )
  await Bun.write(join(context, "bundles", "downloads.json"), downloads)
  await Bun.write(join(context, "start.sh"), Bun.file(join(import.meta.dir, "start.sh")))
  await Bun.write(join(context, "start.js"), await Stage.startProgram())
  const bun = Schema.decodeUnknownSync(Root)(
    await Bun.file(join(BundleBuild.root, "package.json")).json(),
  ).packageManager.replace(/^bun@/, "")
  const dockerfile = [
    `FROM oven/bun:${bun}`,
    await Bun.file(join(import.meta.dir, "../e2b/e2b.Dockerfile")).text(),
    // oxlint-disable-next-line ren/no-comments -- oven/bun's WORKDIR is /home/bun/app, which the machine's user cannot enter.
    "WORKDIR /home/user",
    `COPY bundles ${bundlesFolder}`,
    `RUN su user -s /bin/sh -c 'bun /opt/ren/start.js prepare "$(cat ${bundlesFolder}/downloads.json)"' && rm -rf ${bundlesFolder}`,
    `CMD ["/opt/ren/start.sh"]`,
  ].join("\n")
  await Bun.write(join(context, "Dockerfile"), `${dockerfile}\n`)
  const version = BundleBuild.hash([
    { path: "Dockerfile", content: new TextEncoder().encode(dockerfile) },
    { path: "downloads.json", content: new TextEncoder().encode(downloads) },
  ])
  const tag = `${options.name}:${version}`
  await Bun.$`docker build --tag ${tag} --tag ${options.name}:latest ${context}`
  await rm(context, { recursive: true, force: true })
  // oxlint-disable-next-line ren/no-comments -- Each build is about 1.6 GB. Older builds go, except one that a brain container still runs: Docker refuses to remove it.
  const older = (await Bun.$`docker images ${options.name} --format {{.Tag}}`.text())
    .split("\n")
    .filter((each) => /^[0-9a-f]{16}$/u.test(each) && `${options.name}:${each}` !== tag)
  if (older.length > 0) await Bun.$`docker image rm ${older.map((each) => `${options.name}:${each}`)}`.nothrow().quiet()
  return tag
}

if (import.meta.main) process.stdout.write(`DOCKER_IMAGE=${await build({ name: process.argv[2] ?? "ren-machine" })}\n`)
