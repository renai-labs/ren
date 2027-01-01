export * as History from "./history.js"

import { SessionFiles } from "@ren/schema/session-files"
import { Effect } from "effect"
import { Git } from "./git.js"
import type { References } from "./references.js"

export type Ask = (args: ReadonlyArray<string>, input?: string) => ReturnType<Git.Run>

export interface Options {
  readonly path: string
  readonly isOwnBranchOnly: boolean
  readonly isOfOwner: boolean
  readonly checkedOut: ReadonlyArray<string>
  readonly shallow: ReadonlyArray<string>
  // oxlint-disable-next-line ren/no-comments -- The changes that an unfinished rebase or merge set aside. No reference names them.
  readonly setAside: ReadonlyArray<string>
}

// oxlint-disable-next-line ren/no-comments -- Commits that the remote had at the last fetch, or that only a tag has. The remote can have deleted their branch since, and a tag cannot tell if it was pushed. So few of them move, and many must still be on the remote.
const maxPushedBytes = 10_000_000

// oxlint-disable-next-line ren/no-comments -- The main branch is the safest base: a remote deletes the others when they are merged.
const mainNames = ["HEAD", "main", "master"]

const referencesOf = Effect.fnUntraced(function* (ask: Ask) {
  const format = "--format=%(refname) %(objectname) %(objecttype) %(*objectname) %(*objecttype)"
  return Git.linesOf(yield* ask(["for-each-ref", format])).map((line) => {
    const [name = "", object = "", type = "", tagged = "", taggedType = ""] = line.split(" ")
    return { name, object, commit: type === "commit" ? object : taggedType === "commit" && tagged }
  })
})

const remotesOf = Effect.fnUntraced(function* (ask: Ask, isKnown: (name: string) => boolean) {
  const settings = yield* ask(["config", "--null", "--get-regexp", "^remote\\..*\\.(url|promisor)$"]).pipe(
    Git.orNothing,
  )
  const entries = Git.linesOf(settings, "\0").map((entry) => {
    const key = entry.slice(0, entry.indexOf("\n"))
    return {
      name: key.slice("remote.".length, key.lastIndexOf(".")),
      isAddress: key.endsWith(".url"),
      value: entry.slice(key.length + 1),
    }
  })
  const remotes = entries.filter((entry) => entry.isAddress)
  // oxlint-disable-next-line ren/no-comments -- A remote that was never fetched and never pushed to has no commits that this repository knows. It counts as no remote.
  const usable = remotes.filter((remote) => Git.isDownloadable(remote.value) && isKnown(remote.name))
  const chosen = usable.find((remote) => remote.name === "origin") ?? usable.at(0)
  return {
    chosen,
    others: remotes.filter((remote) => remote !== chosen),
    isPartial: entries.some((entry) => !entry.isAddress && entry.value !== "false"),
  }
})

const stashesOf = Effect.fnUntraced(function* (ask: Ask) {
  const listed = yield* ask(["log", "--walk-reflogs", "--no-show-signature", "--format=%H %gs", "refs/stash"])
  return Git.linesOf(listed).map((line) => ({
    commit: line.slice(0, line.indexOf(" ")),
    branch: /^(?:WIP on|On) (.*?): /u.exec(line.slice(line.indexOf(" ") + 1))?.at(1) ?? "",
  }))
})

const newestOf = Effect.fnUntraced(function* (ask: Ask, commits: ReadonlyArray<string>) {
  if (commits.length === 0) return null
  return (yield* ask(["rev-list", "--no-walk=sorted", "--max-count=1", ...commits.slice(0, 1000)])).trim()
})

const onRemoteNamed = (name: string | undefined) => (name ? [`--remotes=${name}`] : [])

const excluding = (commits: ReadonlyArray<string>) => commits.map((commit) => `^${commit}\n`).join("")

const bytesOf = Effect.fnUntraced(function* (ask: Ask, tips: ReadonlyArray<string>, excluded: ReadonlyArray<string>) {
  if (tips.length === 0) return 0
  return Number(yield* ask(["rev-list", "--objects", "--disk-usage", ...tips, "--stdin"], excluding(excluded)))
})

// oxlint-disable-next-line ren/no-comments -- What the chat's worktree has in the repository of its owner, and what is not the branch that moves. The owner's own branches and stashes stay without a word.
const leftWithOwner = Effect.fnUntraced(function* (
  ask: Ask,
  options: Options,
  found: {
    readonly references: Effect.Success<ReturnType<typeof referencesOf>>
    readonly stashes: Effect.Success<ReturnType<typeof stashesOf>>
    readonly headReference: string
    readonly unpushed: ReadonlySet<string>
    readonly remote: { readonly name: string } | undefined
  },
) {
  const checkedOut = new Set(options.checkedOut.flatMap((name) => [`refs/heads/${name}`, name]))
  const branches = found.references.filter(
    (each) =>
      each.name.startsWith("refs/heads/") &&
      each.name !== found.headReference &&
      (checkedOut.has(each.name) || checkedOut.has(each.object)),
  )
  const counted = yield* Effect.forEach(branches, (branch) =>
    ask(["rev-list", "--count", branch.name, "--not", "HEAD", ...onRemoteNamed(found.remote?.name)]).pipe(
      Effect.map((count) => ({ name: branch.name.slice("refs/heads/".length), commits: Number(count) })),
    ),
  )
  const tags = found.references.filter(
    (each) => each.name.startsWith("refs/tags/") && each.commit && found.unpushed.has(each.commit),
  )
  const stashed = found.stashes.filter(
    (stash) =>
      stash.branch === "(no branch)" ||
      found.headReference === `refs/heads/${stash.branch}` ||
      checkedOut.has(`refs/heads/${stash.branch}`),
  )
  return [
    ...counted
      .filter((branch) => branch.commits > 0)
      .map((branch) => `the branch ${branch.name} of ${options.path} (unpushed commits: ${branch.commits})`),
    ...tags.map((tag) => `the tag ${tag.name.slice("refs/tags/".length)} of ${options.path}`),
    ...stashed.map((stash) => `a stash of ${options.path} that was made on ${stash.branch}`),
  ]
})

const isBranchOrTag = (name: string) => name.startsWith("refs/heads/") || name.startsWith("refs/tags/")

const ofGitItself = /^refs\/(?:remotes|stash$|bisect|prefetch|ren)/u

const maxNamed = 20

// oxlint-disable-next-line ren/no-comments -- A clone can have thousands of references of one kind, such as refs/pull.
const namesOf = (path: string, names: ReadonlyArray<string>) => {
  const kinds = [...Map.groupBy(names, (name) => name.split("/").slice(0, 2).join("/"))]
  return [
    ...kinds.flatMap(([, each]) => each.slice(0, maxNamed)).map((name) => `the reference ${name} of ${path}`),
    ...kinds
      .filter(([, each]) => each.length > maxNamed)
      .map(([kind, each]) => `${each.length - maxNamed} more references in ${kind} of ${path}`),
  ]
}

const stdin = (commits: ReadonlyArray<string>) => commits.map((commit) => `${commit}\n`).join("")

const splitOf = Effect.fnUntraced(function* (
  ask: Ask,
  tips: ReadonlyArray<string>,
  known: { readonly options: ReadonlyArray<string>; readonly commits: ReadonlyArray<string> },
) {
  if (tips.length === 0) return { commits: new Set<string>(), boundary: [] }
  const listed = Git.linesOf(
    yield* ask(["rev-list", "--boundary", "--stdin", ...tips, ...known.options], excluding(known.commits)),
  )
  return {
    commits: new Set(listed.filter((commit) => !commit.startsWith("-"))),
    boundary: listed.filter((commit) => commit.startsWith("-")).map((commit) => commit.slice(1)),
  }
})

// oxlint-disable-next-line ren/no-comments -- The commits that no other one of them reaches, and that the base does not reach.
const outermostOf = Effect.fnUntraced(function* (ask: Ask, commits: ReadonlyArray<string>, base: string | null) {
  if (commits.length === 0) return []
  const listed = Git.linesOf(
    yield* ask(["rev-list", "--parents", "--stdin"], `${stdin(commits)}${excluding(base ? [base] : [])}`),
  ).map((line) => line.split(" "))
  const parents = new Set(listed.flatMap((line) => line.slice(1)))
  return listed.flatMap((line) => line.slice(0, 1)).filter((commit) => !parents.has(commit))
})

const baseOf = Effect.fnUntraced(function* (
  ask: Ask,
  objects: ReadonlyMap<string, string>,
  remote: string,
  onRemote: ReadonlyArray<string>,
) {
  const main = mainNames.flatMap((name) => objects.get(`refs/remotes/${remote}/${name}`) ?? [])
  return main.at(0) ?? (yield* newestOf(ask, onRemote))
})

const commitsOf = (references: ReadonlyArray<{ readonly commit: string | false }>) =>
  references.flatMap((each) => each.commit || [])

const addressOf = Effect.fnUntraced(function* (
  ask: Ask,
  remote: { readonly name: string; readonly value: string } | undefined,
) {
  if (!remote) return { url: null }
  const url = Git.withoutLogin(remote.value)
  const ownUrl = (yield* ask(["config", "--get", Git.ownUrlSetting]).pipe(Git.orNothing)).trim()
  return { url, ...(ownUrl && SessionFiles.httpsOf(ownUrl) === url && { ownUrl }) }
})

export const read = Effect.fnUntraced(function* (ask: Ask, options: Options) {
  const head = (yield* ask(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).pipe(Git.orNothing)).trim()
  const headReference = (yield* ask(["symbolic-ref", "--quiet", "HEAD"]).pipe(Git.orNothing)).trim()
  const all = yield* referencesOf(ask)
  const remotes = yield* remotesOf(ask, (name) => all.some((each) => each.name.startsWith(`refs/remotes/${name}/`)))
  const remote = remotes.chosen
  const allStashes = all.some((each) => each.name === "refs/stash") ? yield* stashesOf(ask) : []
  const stashes = [
    ...options.setAside.map((commit) => ({ commit, branch: "" })),
    ...(options.isOwnBranchOnly ? [] : allStashes),
  ]
  const branches = all.filter((each) =>
    options.isOwnBranchOnly ? each.name === headReference : each.name.startsWith("refs/heads/"),
  )
  const tags = options.isOwnBranchOnly ? [] : all.filter((each) => each.name.startsWith("refs/tags/"))
  const own = head ? [head] : []
  const seenTips = options.isOwnBranchOnly ? own : [...own, "--branches"]
  const work = {
    head,
    remote,
    isPartial: remotes.isPartial,
    // oxlint-disable-next-line ren/no-comments -- The first commits of a shallow clone came from the remote, whichever reference has them.
    shallow: remote ? options.shallow : [],
    seenTips,
    branchTips: [...seenTips, ...stashes.map((stash) => stash.commit)],
    branchCommits: [...own, ...commitsOf(branches), ...commitsOf(stashes)],
    tagCommits: commitsOf(tags),
    objects: new Map(all.map((each) => [each.name, each.object])),
  }
  const split = yield* divide(ask, work)
  const others = all.filter((each) => !isBranchOrTag(each.name) && !ofGitItself.test(each.name))
  const stays = options.isOfOwner
    ? yield* leftWithOwner(ask, options, {
        references: all,
        stashes: allStashes,
        headReference,
        unpushed: split.unpushed,
        remote,
      })
    : namesOf(
        options.path,
        others.map((each) => each.name),
      )
  return {
    identity: {
      path: options.path,
      ...(yield* addressOf(ask, remote)),
      base: split.base,
      remoteCommits: split.remoteCommits,
      head: head || null,
      branch: headReference.replace(/^refs\/heads\//u, "") || null,
    },
    unpushedCommits: split.seenCommits,
    tips: split.tips,
    excluded: split.excluded,
    commitBytes: split.bytes,
    references: [
      ...[...branches, ...tags].map((each): References.Reference => ({ name: each.name, object: each.object })),
      ...stashes.map((stash, index): References.Reference => ({
        name: `refs/ren/stash/${String(index).padStart(6, "0")}`,
        object: stash.commit,
      })),
    ],
    // oxlint-disable-next-line ren/no-comments -- The remote makes these for its pull requests, so it has them.
    onlyHere: stays.filter((each) => !/refs\/(?:pull|merge-requests)\b/u.test(each)),
    leftBehind: [
      ...remotes.others.map((each) => `the remote ${each.name} of ${options.path}: ${Git.withoutLogin(each.value)}`),
      ...stays,
    ],
  }
})

// oxlint-disable-next-line ren/no-comments -- Which commits the pack has, and which ones the new machine gets from the remote.
const divide = Effect.fnUntraced(function* (
  ask: Ask,
  work: {
    readonly remote: { readonly name: string } | undefined
    readonly isPartial: boolean
    readonly shallow: ReadonlyArray<string>
    readonly seenTips: ReadonlyArray<string>
    readonly branchTips: ReadonlyArray<string>
    readonly branchCommits: ReadonlyArray<string>
    readonly tagCommits: ReadonlyArray<string>
    readonly objects: ReadonlyMap<string, string>
  },
) {
  const pushed = {
    options: [
      ...(work.isPartial ? ["--exclude-promisor-objects"] : []),
      ...(work.remote ? ["--not", ...onRemoteNamed(work.remote.name)] : []),
    ],
    commits: work.shallow,
  }
  const branches = yield* splitOf(ask, work.branchTips, pushed)
  const hasTags = work.tagCommits.length > 0
  const tags = hasTags
    ? yield* splitOf(ask, ["--tags"], { ...pushed, commits: [...work.shallow, ...branches.commits] })
    : { commits: new Set<string>(), boundary: [] }
  const seenCommits =
    work.seenTips.length === work.branchTips.length
      ? branches.commits.size
      : (yield* splitOf(ask, work.seenTips, pushed)).commits.size
  const tips = [...work.branchTips, ...(hasTags ? ["--tags"] : [])]
  if (!work.remote) {
    const bytes = yield* bytesOf(ask, tips, [])
    return { unpushed: branches.commits, seenCommits, tips, base: null, remoteCommits: [], excluded: [], bytes }
  }

  const isMoving = (commit: string) => branches.commits.has(commit) || tags.commits.has(commit)
  const onRemote = [...branches.boundary, ...tags.boundary, ...work.branchCommits, ...work.tagCommits].filter(
    (commit) => !isMoving(commit),
  )
  const base = yield* baseOf(ask, work.objects, work.remote.name, onRemote)
  // oxlint-disable-next-line ren/no-comments -- A tag above an unpushed commit is the chat's own, so the remote cannot have it.
  const isOnWork = tags.boundary.some((commit) => branches.commits.has(commit))
  const chosen = yield* choose(ask, {
    tips,
    base,
    onRemote,
    tagged: isOnWork ? [] : work.tagCommits.filter((commit) => tags.commits.has(commit)),
    canMovePushed: !work.isPartial && work.shallow.length === 0,
  })
  return { unpushed: branches.commits, seenCommits, tips, base, ...chosen }
})

const choose = Effect.fnUntraced(function* (
  ask: Ask,
  options: {
    readonly tips: ReadonlyArray<string>
    readonly base: string | null
    readonly onRemote: ReadonlyArray<string>
    readonly tagged: ReadonlyArray<string>
    readonly canMovePushed: boolean
  },
) {
  const least = options.base ? [options.base] : []
  const without = Effect.fnUntraced(function* (commits: ReadonlyArray<string>) {
    const remoteCommits = yield* outermostOf(ask, commits, options.base)
    const excluded = [...least, ...remoteCommits]
    return { remoteCommits, excluded, bytes: yield* bytesOf(ask, options.tips, excluded) }
  })
  const withoutPushed = yield* without(options.onRemote)
  const withoutTags =
    options.tagged.length > 0 ? yield* without([...options.onRemote, ...options.tagged]) : withoutPushed
  if (withoutPushed.bytes - withoutTags.bytes > maxPushedBytes) return withoutTags
  if (!options.canMovePushed) return withoutPushed
  const withPushed = yield* without([])
  return withPushed.bytes - withoutPushed.bytes > maxPushedBytes ? withoutPushed : withPushed
})
