import "./clock.js"
import "./stage.css"
import { isStory, metaOf, type Story } from "../kit/story.js"
import { readStageParams, type StageCommand, type StageParams, type StoryMeta } from "../protocol.js"
import { createController, expectingThrow, setPost } from "./harness.js"
import { createPost, forwardInput, watchConsole, watchGeometry } from "./report.js"

const base = "/__dev__/src/stories/"
const suffix = ".story.tsx"
const stamps = new Map<string, number>()
const dirty = new Set<string>()
let openLane = ""
let stamp = 0

const laneOf = (file: string) => file.split("/")[0] ?? ""

/**
 * Stories are imported by URL, not through an import glob, so adding or editing one never reloads every open stage.
 * The dev server announces a change; a stage reloads only when the change is in the folder of the story it shows,
 * and otherwise fetches the changed file afresh the next time it is asked for.
 */
const load = (file: string) =>
  import(/* @vite-ignore */ `${base}${file}${suffix}${stamps.has(file) ? `?t=${stamps.get(file)}` : ""}`) as Promise<
    Record<string, unknown>
  >

import.meta.hot?.on("ren:story", (data: { file: string }) => {
  const lane = laneOf(data.file)
  dirty.add(lane)
  stamp += 1
  if (data.file.endsWith(suffix)) stamps.set(data.file.slice(0, -suffix.length), stamp)
  if (lane === openLane) window.location.reload()
})

const initial = readStageParams(window.location.search)
let run = 0
const post = createPost(initial.frame, () => run)
const container = document.getElementById("root")
if (container === null) throw new Error("Missing #root element")

const storiesOf = (file: string, module: Record<string, unknown>) =>
  Object.entries(module).flatMap(([name, value]) =>
    isStory(value) ? [{ id: name === "default" ? file : `${file}:${name}`, story: value }] : [],
  )

async function manifest() {
  const stories: StoryMeta[] = []
  const failed: Array<{ file: string; message: string }> = []
  const files: ReadonlyArray<string> = await fetch("/__dev__/stories.json").then((response) => response.json())
  await Promise.all(
    files.map(async (file) => {
      try {
        for (const found of storiesOf(file, await load(file))) stories.push(metaOf(found.id, file, found.story))
      } catch (error) {
        failed.push({ file, message: error instanceof Error ? error.message : String(error) })
      }
    }),
  )
  post({ type: "manifest", stories: stories.toSorted((left, right) => left.id.localeCompare(right.id)), failed })
}

const routeStory = (path: string): Story => ({
  __story: true,
  title: path,
  section: "System pages",
  source: [],
  route: () => path,
})

async function find(params: StageParams): Promise<Story | string> {
  if (params.route) return routeStory(params.route)
  const [file = "", name = "default"] = params.story.split(":")
  openLane = laneOf(file)
  if (dirty.has(openLane)) {
    window.location.reload()
    return new Promise(() => undefined)
  }
  try {
    const found = (await load(file))[name]
    return isStory(found) ? found : `stories/${file}${suffix} has no story export named "${name}".`
  } catch (error) {
    return `stories/${file}${suffix} failed to load: ${error instanceof Error ? error.message : String(error)}`
  }
}

if (window.parent === window) document.documentElement.dataset["stageAlone"] = ""
setPost(post)
watchConsole(post, expectingThrow)
const remeasure = watchGeometry(post, () => controller.fill())
forwardInput(post)
const controller = createController({ container, post, find, onSwitch: remeasure })

const probe = document.createElement("div")
probe.style.cssText = "position:fixed;visibility:hidden;background:var(--background)"
document.body.append(probe)

function show(params: StageParams) {
  run = params.run
  void controller
    .show({ ...params, frame: initial.frame })
    .then(() => post({ type: "surface", color: getComputedStyle(probe).backgroundColor }))
}

window.addEventListener("message", (event: MessageEvent<StageCommand>) => {
  if (event.origin !== window.location.origin || event.data?.to !== "ren-stage") return
  if (event.data.type === "manifest") void manifest()
  if (event.data.type === "update") show(event.data.params)
})

if (new URLSearchParams(window.location.search).has("manifest")) void manifest()
if (initial.story || initial.route) show(initial)
post({ type: "hello" })
