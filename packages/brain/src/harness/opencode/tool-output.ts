export * as RenToolOutput from "./tool-output.js"

import type { EnvironmentFiles } from "@opencode/core/environment/files"
import { Location } from "@opencode/core/location"
import { State } from "@opencode/core/state"
import type { Tool } from "@opencode/core/tool"
import {
  cutNote,
  DIRECTORY,
  type Editor,
  fileName,
  keepEnds,
  MAX_BYTES,
  MAX_LINES,
  newlinesIn,
  RETENTION,
  Service,
  ToolOutput,
} from "@opencode/core/tool-output"
import type { Workspace } from "@opencode/schema/workspace"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { HandApi } from "@ren/hand-api/hand-api"
import { Hand } from "@ren/schema/hand"
import { Clock, Duration, Effect, Layer, Predicate } from "effect"
import { ChildProcess, type ChildProcessSpawner } from "effect/process"
import path from "node:path"

interface Limits {
  maxLines: number
  maxBytes: number
}

interface ChatHand {
  readonly isDevice: Effect.Effect<boolean>
  readonly overrides: EnvironmentFiles.FilesImpl
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
}

const sweepEvery = Duration.hours(1)

const join = (text: string, item: Tool.Content) => {
  if (item.type !== "text") return text
  return text === "" || text.endsWith("\n") ? text + item.text : `${text}\n${item.text}`
}

// oxlint-disable-next-line ren/no-comments -- As OpenCode's ToolOutput, but a long result is saved on the chat's hand, where the chat's read tool finds it. On a person's own device that is Ren's folder there: the brain's own data folder has no place on it. A chat with no hand keeps OpenCode's own.
const layer = (handOf: (workspaceId: Workspace.ID) => ChatHand) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const openCode = yield* Service
      const location = yield* Location.Service
      if (!location.workspaceID) return openCode
      const hand = handOf(location.workspaceID)
      const data = (yield* Global.Service).data
      const directoryNow = Effect.map(hand.isDevice, (isDevice) =>
        path.join(isDevice ? Hand.sharedDirectoryOf({ directory: location.directory }) : data, DIRECTORY),
      )
      const scope = yield* Effect.scope
      const state = State.create<Limits, Editor>({
        name: "tool-output",
        initial: () => ({ maxLines: MAX_LINES, maxBytes: MAX_BYTES }),
        editor: (editor) => ({
          configure: (limits) => {
            if (Predicate.isNumber(limits.maxLines)) editor.maxLines = limits.maxLines
            if (Predicate.isNumber(limits.maxBytes)) editor.maxBytes = limits.maxBytes
          },
        }),
      })
      const sweep = directoryNow.pipe(
        Effect.flatMap((directory) =>
          hand.spawner.string(
            ChildProcess.make("sh", [
              "-c",
              `find "$1" -maxdepth 1 -type f -name 'tool_*' -mmin "+$2" -delete`,
              "ren-sweep",
              directory,
              String(Duration.toMinutes(RETENTION)),
            ]),
          ),
        ),
        Effect.asVoid,
        Effect.catchCause((cause) => Effect.logWarning("Removing old tool output from the hand failed", cause)),
      )
      const swept = { nextAtMs: 0 }
      // oxlint-disable-next-line ren/no-comments -- Only after a save: the hand is awake then, and old output alone never wakes it.
      const sweepSometimes = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        if (now < swept.nextAtMs) return
        swept.nextAtMs = now + Duration.toMillis(sweepEvery)
        yield* sweep.pipe(Effect.withErrorReporting, Effect.forkIn(scope))
      })
      const write = Effect.fnUntraced(function* (file: string, bytes: Uint8Array) {
        yield* hand.overrides.write(file, bytes.subarray(0, HandApi.maxFileBytes))
        yield* Effect.forEach(
          Array.from({ length: Math.ceil(bytes.length / HandApi.maxFileBytes) - 1 }, (_, index) =>
            bytes.subarray((index + 1) * HandApi.maxFileBytes, (index + 2) * HandApi.maxFileBytes),
          ),
          (part) => hand.overrides.append(file, part),
          { discard: true },
        )
        yield* sweepSometimes
      })
      return Service.of({
        transform: state.transform,
        reload: state.reload,
        truncate: Effect.fnUntraced(function* (result) {
          if (Predicate.isNotUndefined(result.metadata?.truncated)) return result
          // oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access -- the Cloudflare types declare Buffer as `any`
          const bytes: Parameters<typeof keepEnds>[0] = Buffer.from(result.content.reduce(join, ""), "utf-8")
          const limits = state.get()
          const lines = newlinesIn(bytes) + (bytes.at(-1) === 10 ? 0 : 1)
          if (lines <= limits.maxLines && bytes.length <= limits.maxBytes)
            return { ...result, metadata: { ...result.metadata, truncated: false } }
          const file = path.join(yield* directoryNow, fileName())
          const failure = yield* write(file, bytes).pipe(
            Effect.as(undefined),
            Effect.catch((error) =>
              Effect.logWarning("Saving a tool's full output on the hand failed", error).pipe(
                Effect.as(error.cause instanceof Error ? error.cause.message.split("\n").at(0) : error.message),
              ),
            ),
          )
          const ends = keepEnds(bytes, bytes, 0, bytes.length, limits.maxBytes, limits.maxLines)
          const saved = Predicate.isUndefined(failure)
            ? `full output saved to ${file}`
            : `full output could not be saved: ${failure}`
          const shown = [ends.start.toString("utf-8"), cutNote(ends, lines, saved), ends.end.toString("utf-8")]
            .filter((part) => part !== "")
            .map((part) => part.replace(/\r?\n$/, ""))
            .join("\n\n")
          const first = result.content.findIndex((item) => item.type === "text")
          return {
            ...result,
            content: result.content.flatMap((item, index): ReadonlyArray<Tool.Content> => {
              if (item.type !== "text") return [item]
              return index === first ? [{ ...item, text: shown }] : []
            }),
            metadata: {
              ...result.metadata,
              truncated: true,
              ...(Predicate.isUndefined(failure) && { outputPath: file }),
            },
          }
        }),
        save: Effect.fnUntraced(function* (bytes, extension) {
          const file = path.join(yield* directoryNow, fileName() + extension)
          yield* write(file, bytes).pipe(Effect.orDie)
          return file
        }),
        cleanup: () => sweep,
      })
    }),
  )

export const node = (handOf: (workspaceId: Workspace.ID) => ChatHand) =>
  LayerNode.make({
    service: Service,
    tag: ToolOutput.node.tag,
    layer: layer(handOf),
    deps: [ToolOutput.node.mapLayer((own) => own), Location.node, Global.node],
  })
