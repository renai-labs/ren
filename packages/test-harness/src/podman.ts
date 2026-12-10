export * as Podman from "./podman.js"

import { existsSync } from "node:fs"
import { join } from "node:path"

// oxlint-disable-next-line ren/no-comments -- Rootless Podman keeps its images under the data home. In a test home it would build every image again and leave files owned by its sub-uids, which the next run cannot remove. The returned variables keep it on the person's own store; none when there is no rootless store.
export const storage = async (
  person: Readonly<Record<string, string | undefined>>,
  directory: string,
): Promise<Readonly<Record<string, string>>> => {
  if (person.CONTAINERS_STORAGE_CONF) return { CONTAINERS_STORAGE_CONF: person.CONTAINERS_STORAGE_CONF }
  if (!person.HOME || !person.XDG_RUNTIME_DIR) return {}
  const graph = join(person.HOME, ".local", "share", "containers", "storage")
  if (!existsSync(graph)) return {}
  const file = join(directory, "containers-storage.conf")
  await Bun.write(
    file,
    `[storage]\ndriver = "overlay"\ngraphroot = "${graph}"\nrunroot = "${join(person.XDG_RUNTIME_DIR, "containers")}"\n`,
  )
  return { CONTAINERS_STORAGE_CONF: file }
}
