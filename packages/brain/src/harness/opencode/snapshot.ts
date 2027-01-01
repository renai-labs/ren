export * as RenSnapshot from "./snapshot.js"

import { Location } from "@opencode/core/location"
import { RelativePath } from "@opencode/core/schema"
import { Snapshot } from "@opencode/core/snapshot"
import { State } from "@opencode/core/state"
import { VcsPatch } from "@opencode/core/vcs/patch"
import type { Workspace } from "@opencode/schema/workspace"
import { tags } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Identifier } from "@ren/schema/identifier"
import { Context, Deferred, Duration, Effect, Fiber, Layer, Ref, type Scope, Semaphore } from "effect"
import { ChildProcess, type ChildProcessSpawner } from "effect/process"
import { posix } from "node:path"
import { RenVcs } from "./vcs.js"

// oxlint-disable-next-line ren/no-comments -- One run on the hand per call. As OpenCode's snapshots (`snapshot.ts`, `git.ts` capture and restore): a git store of its own per repository, which borrows the repository's objects and first index, takes the repository's ignore rules and skips untracked files over 2 MB. Each run writes a copy of the store's index, so two runs never share a lock. A tree can have a name, `refs/ren/<id>`, in the order of its captures. Nothing changed the files between a name that was never captured and the next one, so `tree` gives that one. A diff of some paths is the end of a revert, which can be undone later: it keeps the tree under the name that the revert has. A restore takes only a name that was captured here, because the names of a hand that is gone say nothing about this one. `changes.<workspace>` has the changes of one chat, each as the content before and after: `=` for a file tool of the chat, `?` for a file that changed while a step ran, by a command of the chat or by somebody else. One that ends where the file is and starts at a content that it had since is known already: a subagent or a file tool told it first. A restore writes a file only when it still has what the chat left there, and only over changes of file tools. A file that git does not see, because it is ignored or over 2 MB, can be new, so it stays too. It answers with the files that it leaves as they are. With the tree of an undo that is staged, it writes these too, if they are as they were then. Output: "git" and the answer, "error" when a step failed, or nothing outside a repository and for a restore from trees that are not here.
const script = `
set -e
trap '[ $? = 0 ] || printf "error\\0"' EXIT
[ "$(git rev-parse --is-inside-work-tree 2>/dev/null)" = true ] || exit 0
top=$(git rev-parse --show-toplevel)
scope=$(git rev-parse --show-prefix)
objects=$(git rev-parse --path-format=absolute --git-path objects)
exclude=$(git rev-parse --path-format=absolute --git-path info/exclude)
seed=$(git rev-parse --path-format=absolute --git-path index)
GIT_DIR=\${XDG_DATA_HOME:-$HOME/.local/share}/ren/snapshot/$(printf %s "$top" | git hash-object --stdin)
GIT_WORK_TREE=$top
export GIT_DIR GIT_WORK_TREE
cd "$top"
if [ ! -f "$GIT_DIR/HEAD" ]; then
  mkdir -p "$GIT_DIR"
  git init -q
  git config core.autocrlf false
  git config gc.auto 0
  echo "$objects" > "$GIT_DIR/objects/info/alternates"
  cp -p "$seed" "$GIT_DIR/index" 2>/dev/null || true
fi
index=$(mktemp "$GIT_DIR/index.XXXXXX")
trap 'code=$?; rm -f "$index" "$index".*; [ "$code" = 0 ] || printf "error\\0"' EXIT
cp -p "$GIT_DIR/index" "$index" 2>/dev/null || rm -f "$index"
export GIT_INDEX_FILE="$index"
tree() {
  case $1 in
  refs/ren/*) git for-each-ref --format='%(refname)' refs/ren | LC_ALL=C awk -v name="$1" '$0 >= name { print; exit }' ;;
  *) printf %s "$1" ;;
  esac
}
current() {
  cp "$exclude" "$GIT_DIR/info/exclude" 2>/dev/null || true
  git --literal-pathspecs ls-files -z --others --exclude-standard -- "./$scope" |
    xargs -0 sh -c 'for file do [ -f "$file" ] && [ "$(wc -c < "$file")" -gt 2097152 ] && printf ":(exclude,literal)%s\\0" "$file"; done; true' sh > "$index.skip"
  { printf './%s\\0' "$scope"; cat "$index.skip"; } | git add --all --pathspec-from-file=- --pathspec-file-nul
  tree=$(git write-tree)
}
changes=$GIT_DIR/changes.$0
ledger='
  function add(isSure, from, to, path) {
    if (!(path in left) || from != left[path]) { seen[path, ++run[path], from]; safe[path, ++part[path], from] }
    if (!isSure) part[path]++
    seen[path, run[path], to]; safe[path, part[path], to]
    left[path] = to
  }
  function isKnown(from, to, path) { return path in left && left[path] == to && (path, run[path], from) in seen }
  function isOfChat(from, to, path) { return path in left && left[path] == to && (path, part[path], from) in safe }
  BEGIN { FS = "\\t" }
  FILENAME == ARGV[1] { split($1, word, " "); add(word[1] == "=", word[2], word[3], $2); next }
  { split(substr($1, 2), word, " ") }
'
isOfChat() {
  printf '%s\\n' "$1" > "$index.raw"
  awk "$ledger"'
    { isSame = word[1] == word[2] || word[1] == "000000" || word[2] == "000000"; exit !(isSame && isOfChat(word[3], word[4], $2)) }
  ' "$changes" "$index.raw"
}
isAsIn() {
  [ -n "$1" ] && git --literal-pathspecs diff --quiet --no-ext-diff "$1" "$tree" -- "$2"
}
hasTrees() {
  known=
  while [ $# -gt 1 ]; do
    [ "$2" = "$known" ] || git cat-file -e "$2^{tree}" 2>/dev/null || return 1
    known=$2
    shift 2
  done
}
isSeen() { [ -n "$(git --literal-pathspecs ls-files -- "$1" | head -n 1)" ]; }
putBack() {
  git --literal-pathspecs diff --quiet --no-ext-diff -- "$2" || return 1
  if [ -z "$(git --literal-pathspecs ls-tree "$1" -- "$2")" ]; then
    rm -f -- "$2"
    return
  fi
  replaces=$(! isSeen "$2" || printf %s -f)
  git --literal-pathspecs ls-tree -z "$1" -- "$2" | git update-index -z --index-info && git checkout-index $replaces -- "$2"
}
case $1 in
capture)
  current
  mv -f "$index" "$GIT_DIR/index"
  [ -z "$2" ] || git update-ref "$2" "$tree"
  printf 'git\\0%s\\0' "$tree"
  ;;
files)
  from=$(tree "$2") to=$(tree "$3")
  git -c core.quotepath=false diff --raw --no-abbrev --no-renames "$from" "$to" > "$index.raw"
  git diff --name-only --no-renames -z "$from" "$to" > "$index.out"
  shift 3
  while [ $# -gt 2 ]; do
    printf '= %s %s\\t%s%s\\n' "$1" "$2" "$scope" "$3" >> "$changes"
    shift 3
  done
  : >> "$changes"
  awk "$ledger"'
    !isKnown(word[3], word[4], $2) { print "? " word[3] " " word[4] "\\t" $2 }
  ' "$changes" "$index.raw" > "$index.new"
  cat "$index.new" >> "$changes"
  printf 'git\\0'
  cat "$index.out"
  ;;
diff)
  name=$2 from=$(tree "$2") to=$(tree "$3") context=$4 limit=$5
  shift 5
  case $name in refs/ren/*) [ $# -eq 0 ] || git update-ref "$name" "$(git rev-parse "$from")" ;; esac
  git --literal-pathspecs -c core.quotepath=false diff --no-ext-diff --no-renames --unified="$context" "$from" "$to" -- "$@" > "$index.out"
  printf 'git\\0'
  head -c "$limit" "$index.out"
  ;;
restore)
  staged=$([ -z "$2" ] || tree "$2")
  shift 2
  hasTrees "$@" || exit 0
  current
  : >> "$changes"
  : > "$index.kept"
  while [ $# -gt 1 ]; do
    raw=$(git --literal-pathspecs -c core.quotepath=false diff --raw --no-abbrev --no-renames "$2" "$tree" -- "$1")
    if ! isSeen "$1" && { [ -e "$1" ] || [ -L "$1" ]; }; then
      printf '%s\\0' "$1" >> "$index.kept"
    elif [ -z "$raw" ]; then
      :
    elif { [ -d "$1" ] && [ ! -L "$1" ]; } || ! { isAsIn "$staged" "$1" || isOfChat "$raw"; } || ! putBack "$2" "$1"; then
      printf '%s\\0' "$1" >> "$index.kept"
    else
      printf '%s\\n' "$raw" | awk -F '\\t' '{ split(substr($1, 2), word, " "); print "= " word[4] " " word[3] "\\t" $2 }' >> "$changes"
    fi
    shift 2
  done
  printf 'git\\0'
  cat "$index.kept"
  ;;
esac
`

const checkEvery = Duration.seconds(2)

export interface Hand {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly answers: Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Runs `effect` before each next use of the hand by a tool, until the scope closes.
  readonly beforeUse: (effect: Effect.Effect<void>) => Effect.Effect<void, never, Scope.Scope>
  readonly writes: Writes
}

interface Write {
  readonly path: string
  readonly from: string
  readonly to: string
}

// oxlint-disable-next-line ren/no-comments -- What the file tools of a chat wrote since the last step ended, as git names contents. A file tool reads a file before it writes it.
export interface Writes {
  readonly wasRead: (path: string, bytes: Uint8Array | undefined) => Effect.Effect<void>
  readonly wasWritten: (path: string, bytes: Uint8Array) => Effect.Effect<void>
  readonly take: Effect.Effect<ReadonlyArray<Write>>
}

const nothing = "0".repeat(40)

const keptReads = 1000

const blobOf = (bytes: Uint8Array | undefined) => {
  if (!bytes) return Effect.succeed(nothing)
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`)
  const blob = new Uint8Array(header.length + bytes.length)
  blob.set(header)
  blob.set(bytes, header.length)
  return Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-1", blob)),
    (hash) => Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join(""),
  )
}

export const makeWrites = (): Writes => {
  const read = new Map<string, string>()
  const written: Array<Write> = []
  return {
    wasRead: (path, bytes) =>
      Effect.map(blobOf(bytes), (blob) => {
        read.delete(path)
        read.set(path, blob)
        const oldest = read.keys().next()
        if (read.size > keptReads && !oldest.done) read.delete(oldest.value)
      }),
    wasWritten: (path, bytes) =>
      Effect.map(blobOf(bytes), (to) => {
        const from = read.get(path)
        read.delete(path)
        if (from) written.push({ path, from, to })
      }),
    // oxlint-disable-next-line ren/no-comments -- The reads stay: a subagent can be between its read and its write when the step of its chat ends.
    take: Effect.sync(() => written.splice(0)),
  }
}

// oxlint-disable-next-line ren/no-comments -- The snapshot of the undo that is staged, when the person asks to undo also the files that it left as they are.
export const Staged = Context.Reference<string>("RenSnapshot.Staged", { defaultValue: () => "" })

// oxlint-disable-next-line ren/no-comments -- All files that an undo takes back, also those that only a subagent changed: OpenCode gives a restore only the files of the chat itself.
export const Files = Context.Reference<ReadonlyMap<RelativePath, Snapshot.ID>>("RenSnapshot.Files", {
  defaultValue: () => new Map(),
})

// oxlint-disable-next-line ren/no-comments -- Gets the files that a restore left as they are. OpenCode keeps them for an undo, but not for a redo.
export const Kept = Context.Reference<Ref.Ref<ReadonlyArray<string>> | undefined>("RenSnapshot.Kept", {
  defaultValue: () => undefined,
})

// oxlint-disable-next-line ren/no-comments -- Git quotes such names, so a write of one counts as a change that nobody knows.
const isQuoted = (path: string) => /["\\\p{Cc}]/u.test(path)

const silent = (operation: Snapshot.Error["operation"]) => new Snapshot.Error({ operation, message: silentMessage })

const silentMessage = "The device does not answer"

const isSilent = (error: Snapshot.Error) => error.message === silentMessage

const goneMessage = "The device does not have these snapshots"

export const isGone = (error: { readonly message: string }) => error.message === goneMessage

// oxlint-disable-next-line ren/no-comments -- OpenCode asks for a snapshot before each answer of the model, also for one with no tool. While no tool used the hand since the last snapshot, the answer is only a name, so a turn of text never wakes the hand. The next use of the hand captures the files under that name first.
const layer = (handOf: (workspaceId: Workspace.ID) => Hand) =>
  Layer.effect(
    Snapshot.Service,
    Effect.gen(function* () {
      const location = yield* Location.Service
      const state = State.create<{ enabled: boolean }, Snapshot.Editor>({
        name: "snapshot",
        initial: () => ({ enabled: true }),
        editor: (editor) => ({
          configure: (enabled) => {
            editor.enabled = enabled
          },
        }),
      })
      if (!location.workspaceID)
        return Snapshot.Service.of({
          transform: state.transform,
          reload: state.reload,
          capture: () => Effect.succeed(undefined),
          files: () => Effect.succeed([]),
          diff: () => Effect.succeed([]),
          restore: () => Effect.void,
        })
      const hand = handOf(location.workspaceID)
      const lock = yield* Semaphore.make(1)
      // oxlint-disable-next-line ren/no-comments -- The end of a stopped turn takes a snapshot, and nothing can interrupt it there. So this waits only while the device answers, and not for the end of the work on one that does not. When the brain closes, a turn ends after the scope of its folder closed. Work in that scope would never start then, and the brain would never close.
      const whileItAnswers = Effect.fnUntraced(function* <A>(
        operation: Snapshot.Error["operation"],
        work: Effect.Effect<A, Snapshot.Error>,
      ) {
        if (!(yield* hand.answers)) return yield* silent(operation)
        const done = yield* Deferred.make<A, Snapshot.Error>()
        const fiber = yield* work.pipe(
          Effect.onExit((exit) => Deferred.done(done, exit)),
          Effect.forkDetach,
        )
        const silence = hand.answers.pipe(
          Effect.delay(checkEvery),
          Effect.repeat({ until: (answers) => !answers }),
          Effect.andThen(Effect.fail(silent(operation))),
        )
        return yield* Effect.raceFirst(Deferred.await(done), silence).pipe(
          Effect.ensuring(Fiber.interrupt(fiber).pipe(Effect.withErrorReporting, Effect.forkDetach)),
        )
      })
      const last: { name?: Snapshot.ID; isUsed: boolean } = { isUsed: false }
      const restored: { kept: ReadonlyArray<string> } = { kept: [] }
      const nameNext = () => (last.name ??= Snapshot.ID.make(`refs/ren/${Identifier.ascending()}`))
      const run = (operation: Snapshot.Error["operation"], args: ReadonlyArray<string>) =>
        hand.spawner
          .string(
            ChildProcess.make("sh", ["-c", script, String(location.workspaceID), ...args], { cwd: location.directory }),
          )
          .pipe(
            Effect.map((output) => output.split("\u0000")),
            Effect.mapError(
              (cause) => new Snapshot.Error({ operation, message: "git did not run on the hand", cause }),
            ),
          )
      const captureAs = Effect.fnUntraced(function* (name: string) {
        const fields = yield* whileItAnswers("capture", run("capture", ["capture", name]))
        if (fields.at(0) === "error") yield* Effect.logWarning("failed to capture snapshot on the hand")
        const tree = fields.at(1)
        return fields.at(0) === "git" && tree ? Snapshot.ID.make(tree) : undefined
      })
      const withoutSnapshot = (error: Snapshot.Error) => Effect.logWarning("failed to capture snapshot", error)
      const captureNamed = lock.withPermit(
        Effect.gen(function* () {
          if (!last.name) return
          yield* captureAs(last.name)
          delete last.name
        }),
      )
      const use = Effect.sync(() => {
        last.isUsed = true
      })
      // oxlint-disable-next-line ren/no-comments -- A hand that does not answer runs no tool either: the name waits for the next use.
      yield* hand.beforeUse(captureNamed.pipe(Effect.andThen(use), Effect.catch(withoutSnapshot)))
      const answer = Effect.fnUntraced(function* (operation: Snapshot.Error["operation"], args: ReadonlyArray<string>) {
        yield* captureNamed.pipe(Effect.catch(withoutSnapshot))
        const work = run(operation, [operation, ...args])
        const fields = yield* operation === "files" ? lock.withPermit(whileItAnswers(operation, work)) : work
        if (operation === "restore" && fields.at(0) === "")
          return yield* new Snapshot.Error({ operation, message: goneMessage })
        if (fields.at(0) !== "git") return yield* new Snapshot.Error({ operation, message: "git failed on the hand" })
        return fields.slice(1)
      })
      const capture = Effect.fn("RenSnapshot.capture")(function* () {
        if (!state.get().enabled) return
        if (!last.isUsed) return nameNext()
        last.isUsed = false
        return yield* lock
          .withPermit(captureAs(""))
          .pipe(Effect.catch((error) => Effect.as(withoutSnapshot(error), isSilent(error) ? nameNext() : undefined)))
      })
      const restore = Effect.fn("RenSnapshot.restore")(function* (input: Snapshot.RestoreInput) {
        if (!state.get().enabled)
          return yield* new Snapshot.Error({ operation: "restore", message: "Snapshots are disabled" })
        const files = new Map([...input.files, ...(yield* Files)])
        const escaped = [...files.keys()].find(
          (file) => posix.isAbsolute(file) || posix.normalize(file).split("/").at(0) === "..",
        )
        if (escaped)
          return yield* new Snapshot.Error({ operation: "restore", message: `Path escapes the project: ${escaped}` })
        restored.kept = []
        if (files.size === 0) return
        nameNext()
        restored.kept = (yield* answer("restore", [yield* Staged, ...[...files].flat()])).filter((file) => file !== "")
        const kept = yield* Kept
        if (kept) yield* Ref.set(kept, restored.kept)
        yield* use
      })
      return Snapshot.Service.of({
        transform: state.transform,
        reload: state.reload,
        capture,
        files: Effect.fn("RenSnapshot.files")(function* (input) {
          const written = (yield* hand.writes.take).flatMap((write) => {
            const path = posix.relative(location.directory, write.path)
            return path.startsWith("../") || isQuoted(path) ? [] : [write.from, write.to, path]
          })
          return (yield* answer("files", [input.from, input.to, ...written]))
            .filter((file) => file !== "")
            .map((file) => RelativePath.make(file))
        }),
        diff: Effect.fn("RenSnapshot.diff")(function* (input) {
          const files = yield* Files
          const paths = input.paths && [...new Set([...input.paths, ...files.keys()])]
          if (paths?.length === 0) return []
          // oxlint-disable-next-line ren/no-comments -- OpenCode restores nothing when the chat itself changed no file.
          const isLate = input.paths?.length === 0
          if (isLate) yield* restore({ files })
          const to = (isLate && (yield* capture())) || input.to
          const fields =
            input.from === to
              ? []
              : yield* answer("diff", [
                  input.from,
                  to,
                  String(input.context ?? 3),
                  String(VcsPatch.MAX_TOTAL_PATCH_BYTES + 1),
                  ...(paths ?? []),
                ])
          // oxlint-disable-next-line ren/no-comments -- The end of a revert: OpenCode saves these files with it. One with an empty patch is a file that the restore left as it is, so the app can name it.
          const kept = restored.kept.filter((file) => paths?.some((path) => path === file))
          return [
            ...RenVcs.diffsOf(fields.join("\u0000")).filter((diff) => !kept.includes(diff.file)),
            ...kept.map((file) => ({ file, patch: "", additions: 0, deletions: 0, status: "modified" as const })),
          ]
        }),
        restore,
      })
    }),
  )

export const node = (handOf: (workspaceId: Workspace.ID) => Hand) =>
  LayerNode.make({
    service: Snapshot.Service,
    tag: tags.values.location,
    layer: layer(handOf),
    deps: [Location.node],
  })
