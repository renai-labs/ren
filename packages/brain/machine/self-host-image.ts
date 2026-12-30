export * as SelfHostImage from "./self-host-image.js"

import { Bundle } from "@ren/schema/bundle"
import { Schema, Struct } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BundleBuild } from "./bundle.js"

const Root = Schema.Struct({ packageManager: Schema.String })

const bundlesFolder = "/tmp/bundles"

// oxlint-disable-next-line ren/no-comments -- E2B's template with Ren's code unpacked at build, for the CPU of the Docker that builds it.
export const build = async (options: { readonly name: string }) => {
  const architecture = (await Bun.$`docker info --format {{.Architecture}}`.text()).trim()
  const cpu = architecture === "aarch64" || architecture === "arm64" ? "arm64" : "x64"
  const context = await mkdtemp(join(tmpdir(), "ren-machine-"))
  try {
    const manifest = await BundleBuild.build(BundleBuild.root, join(context, "bundles"), { cpu })
    const starter = Bundle.keyOf({ kind: "starter", version: Bundle.versionsOf(manifest.parts).starter })
    const downloads = Schema.encodeSync(Bundle.Downloads)(
      manifest.parts.map((bundle) =>
        Struct.assign(bundle, {
          url: `file://${bundlesFolder}/${Bundle.keyOf(bundle)}`,
          tree: Bundle.treeOf(manifest.parts, bundle.kind),
        }),
      ),
    )
    await Bun.write(join(context, "bundles", "downloads.json"), downloads)
    await Bun.write(join(context, "start.sh"), Bun.file(join(import.meta.dir, "start.sh")))
    const bun = Schema.decodeUnknownSync(Root)(
      await Bun.file(join(BundleBuild.root, "package.json")).json(),
    ).packageManager.replace(/^bun@/, "")
    const dockerfile = [
      `FROM oven/bun:${bun}`,
      await Bun.file(join(import.meta.dir, "../e2b/e2b.Dockerfile")).text(),
      // oxlint-disable-next-line ren/no-comments -- The machine's user cannot enter oven/bun's WORKDIR.
      "WORKDIR /home/user",
      // oxlint-disable-next-line ren/no-comments -- A bind mount, so the bundles never become a layer of the image.
      `RUN --mount=type=bind,source=bundles,target=${bundlesFolder} mkdir /tmp/starter && tar -xzf ${bundlesFolder}/${starter} -C /tmp/starter && su user -s /bin/sh -c 'bun /tmp/starter/start.js prepare "$(cat ${bundlesFolder}/downloads.json)"' && rm -r /tmp/starter`,
      `CMD ["/opt/ren/start.sh"]`,
    ].join("\n")
    await Bun.write(join(context, "Dockerfile"), `${dockerfile}\n`)
    const version = BundleBuild.hash([
      { path: "Dockerfile", content: new TextEncoder().encode(dockerfile) },
      { path: "downloads.json", content: new TextEncoder().encode(downloads) },
      { path: "start.sh", content: await Bun.file(join(import.meta.dir, "start.sh")).bytes() },
    ])
    const tag = `${options.name}:${version}`
    await Bun.$`docker build --tag ${tag} --tag ${options.name}:latest ${context}`
    // oxlint-disable-next-line ren/no-comments -- Keep only this build; Docker refuses to remove one that a container runs.
    const older = (await Bun.$`docker images ${options.name} --format {{.Tag}}`.text())
      .split("\n")
      .filter((each) => /^[0-9a-f]{16}$/u.test(each) && `${options.name}:${each}` !== tag)
    if (older.length > 0)
      await Bun.$`docker image rm ${older.map((each) => `${options.name}:${each}`)}`.nothrow().quiet()
    return tag
  } finally {
    await rm(context, { recursive: true, force: true })
  }
}

if (import.meta.main)
  process.stdout.write(`SELF_HOST_MACHINE_IMAGE=${await build({ name: process.argv[2] ?? "ren-machine" })}\n`)
