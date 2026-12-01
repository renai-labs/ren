import { parseArgs } from "util"
import { Schema } from "effect"

const usage = `Usage: bun script/subtree-land.ts <pull request number> [--remote=origin] [--dry-run]

Lands an approved pull request that pulls repos/effect or repos/iron-proxy with git subtree. It moves main to the pull
request's commit (a fast-forward), so the subtree merge commit stays and no other merge commit is made. Repository admins
only: it opens the bypass of the "Require pull requests on main" ruleset for the push and closes it again.`

const args = parseArgs({
  args: process.argv.slice(2),
  options: { remote: { type: "string", default: "origin" }, "dry-run": { type: "boolean", default: false } },
  allowPositionals: true,
})
const number = Number(args.positionals[0])
if (!Number.isSafeInteger(number) || number < 1) {
  console.error(usage)
  process.exit(1)
}
const remote = args.values.remote
const subtrees = ["repos/effect/", "repos/iron-proxy/"]

const PullRequest = Schema.Struct({
  state: Schema.String,
  baseRefName: Schema.String,
  headRefOid: Schema.String,
  isCrossRepository: Schema.Boolean,
  reviewDecision: Schema.String,
})
const pull = Schema.decodeUnknownSync(PullRequest)(
  await Bun.$`gh pr view ${number} --json state,baseRefName,headRefOid,isCrossRepository,reviewDecision`.json(),
)
const repository = (await Bun.$`gh repo view --json nameWithOwner --jq .nameWithOwner`.text()).trim()

await Bun.$`git fetch --quiet ${remote} main ${`pull/${number}/head`}`
const main = (await Bun.$`git rev-parse ${`refs/remotes/${remote}/main`}`.text()).trim()
const head = pull.headRefOid
const parents = (await Bun.$`git rev-list --parents -n 1 ${head}`.text()).trim().split(" ").slice(1)
const subtreeParent = parents[1]
const outside = (await Bun.$`git diff --name-only ${main} ${head}`.text())
  .split("\n")
  .filter((file) => file !== "" && !subtrees.some((prefix) => file.startsWith(prefix)))
const subtreeMessage = subtreeParent === undefined ? "" : await Bun.$`git log -1 --format=%B ${subtreeParent}`.text()

const problems = [
  ...(pull.state === "OPEN" ? [] : [`the pull request is ${pull.state.toLowerCase()}`]),
  ...(pull.baseRefName === "main" ? [] : [`it targets ${pull.baseRefName}, not main`]),
  ...(pull.isCrossRepository ? ["it comes from a fork"] : []),
  ...(pull.reviewDecision === "APPROVED" ? [] : ["it is not approved"]),
  ...(outside.length === 0
    ? []
    : [
        `it changes ${outside.length} files outside ${subtrees.join(" and ")}, such as ${outside.slice(0, 3).join(", ")}`,
      ]),
  ...(parents.length === 2 ? [] : ["its last commit is not a merge commit"]),
  ...(parents[0] === main
    ? []
    : [`its merge commit is not on the latest main (${main.slice(0, 9)}); pull the subtree again`]),
  ...(subtreeMessage.includes("git-subtree-dir:") ? [] : ["its merge commit does not merge a git subtree"]),
]
if (problems.length > 0) {
  console.error(`subtree-land: #${number} cannot land:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`)
  process.exit(1)
}

const Ruleset = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
})
const Actor = Schema.Struct({
  actor_id: Schema.NullOr(Schema.Number),
  actor_type: Schema.String,
  bypass_mode: Schema.String,
})
const ruleset = Schema.decodeUnknownSync(Schema.Array(Ruleset))(
  await Bun.$`gh api ${`repos/${repository}/rulesets`}`.json(),
).find((each) => each.name === "Require pull requests on main")
if (ruleset === undefined) throw new Error('The ruleset "Require pull requests on main" is missing')
const rulesetPath = `repos/${repository}/rulesets/${ruleset.id}`
const actors = Schema.decodeUnknownSync(Schema.Array(Actor))(
  await Bun.$`gh api ${rulesetPath} --jq .bypass_actors`.json(),
)
const setActors = (each: ReadonlyArray<typeof Actor.Type>) =>
  Bun.$`gh api -X PUT ${rulesetPath} --input - --silent < ${Buffer.from(JSON.stringify({ bypass_actors: each }))}`

console.error(`subtree-land: main ${main.slice(0, 9)} -> ${head.slice(0, 9)} (#${number})`)
if (args.values["dry-run"]) process.exit(0)

await setActors(actors.map((actor) => ({ ...actor, bypass_mode: "always" })))
const pushed = await Bun.$`git push ${remote} ${`${head}:refs/heads/main`}`.nothrow()
await setActors(actors)
process.exitCode = pushed.exitCode
