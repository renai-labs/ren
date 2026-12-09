import { Schema } from "effect"
import path from "node:path"

const usage = `Usage: bun script/prune-snapshots.ts [pull request number ...]

Deletes each snapshot.json in migration/ that drizzle-kit no longer reads. It keeps the newest snapshot, each snapshot
that the migration of an open pull request started from, and the snapshots after those. A pull request given as an
argument is not counted: after it rebases, delete its migration and run \`bun run db generate\` again.`

const skipped = process.argv.slice(2).map(Number)
if (skipped.some((number) => !Number.isSafeInteger(number) || number < 1)) {
  console.error(usage)
  process.exit(1)
}

const Snapshot = Schema.Struct({ id: Schema.String, prevIds: Schema.Array(Schema.String) })
const PullRequests = Schema.Array(Schema.Struct({ number: Schema.Number, headRefOid: Schema.String }))

const folder = new URL("../migration", import.meta.url).pathname
const names = new Set([...new Bun.Glob("*/migration.sql").scanSync(folder)].map((file) => path.dirname(file)))
const local = await Promise.all(
  [...new Bun.Glob("*/snapshot.json").scanSync(folder)].map(async (file) => ({
    file,
    snapshot: Schema.decodeUnknownSync(Snapshot)(await Bun.file(`${folder}/${file}`).json()),
  })),
)

const pulls = Schema.decodeUnknownSync(PullRequests)(
  await Bun.$`gh pr list --state open --limit 1000 --json number,headRefOid`.json(),
).filter((pull) => !skipped.includes(pull.number))
await Bun.$`git fetch --quiet origin ${pulls.map((pull) => `pull/${pull.number}/head`)}`
const started = (
  await Promise.all(
    pulls.map(async (pull) =>
      Promise.all(
        (await Bun.$`git ls-tree --full-tree --name-only ${pull.headRefOid} packages/db/migration/`.text())
          .split("\n")
          .map((entry) => path.basename(entry))
          .filter((name) => name !== "" && !names.has(name))
          .map(async (name) => ({
            number: pull.number,
            ids: Schema.decodeUnknownSync(Snapshot)(
              await Bun.$`git show ${`${pull.headRefOid}:packages/db/migration/${name}/snapshot.json`}`.json(),
            ).prevIds,
          })),
      ),
    ),
  )
).flat()

const descendants = (ids: ReadonlySet<string>): ReadonlySet<string> => {
  const next = new Set([
    ...ids,
    ...local.filter((each) => each.snapshot.prevIds.some((id) => ids.has(id))).map((each) => each.snapshot.id),
  ])
  return next.size === ids.size ? ids : descendants(next)
}
const parents = new Set(local.flatMap((each) => each.snapshot.prevIds))
const pinned = new Set(started.flatMap((start) => start.ids))
const keep = descendants(
  new Set(local.map((each) => each.snapshot.id).filter((id) => !parents.has(id) || pinned.has(id))),
)
const stale = local.filter((each) => !keep.has(each.snapshot.id))
await Promise.all(stale.map((each) => Bun.file(`${folder}/${each.file}`).delete()))
console.log(
  [
    ...started.flatMap((start) =>
      local
        .filter((each) => start.ids.includes(each.snapshot.id))
        .map((each) => `Pull request #${start.number} started from ${path.dirname(each.file)}.`),
    ),
    `Deleted ${stale.length} of ${local.length} snapshots.`,
  ].join("\n"),
)
