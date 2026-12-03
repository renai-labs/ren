import { RegistryContext } from "@effect/atom-react"
import { ChatReact } from "@ren/chat/react"
import { createMemoryHistory, Outlet } from "@tanstack/react-router"
import { Component, StrictMode, Suspense, useEffect, useSyncExternalStore, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { toast } from "@ren/ui/sonner"
import { App } from "../../../src/app.js"
import { RouteError } from "../../../src/components/route-error.js"
import { useCurrentChat } from "../../../src/lib/chat.js"
import { Runtime } from "../../../src/lib/runtime.js"
import { useMe } from "../../../src/lib/use-me.js"
import { Platform } from "../../../src/platform/platform.js"
import { createMockFetch } from "../kit/mock/fetch.js"
import { createMockPlatform } from "../kit/mock/platform.js"
import { play } from "../kit/play.js"
import { ctxOf, expectsThrow, isPure, type Ctx, type Story } from "../kit/story.js"
import type { Size, StageParams } from "../protocol.js"
import { resetStageClock } from "./clock.js"
import { applyForce } from "./force-pseudo.js"
import type { Post } from "./report.js"

class Boundary extends Component<
  { children: ReactNode; onCrash: (message: string) => void; expected?: boolean },
  { failed: boolean; error?: unknown }
> {
  override state: { failed: boolean; error?: unknown } = { failed: false }

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error }
  }

  override componentDidCatch(error: unknown) {
    if (this.props.expected) return
    this.props.onCrash(error instanceof Error ? `${error.name}: ${error.message}` : String(error))
  }

  override render() {
    if (!this.state.failed) return this.props.children
    const error = this.state.error
    if (this.props.expected)
      return (
        <RouteError
          error={error instanceof Error ? error : new Error(String(error))}
          reset={() => this.setState({ failed: false })}
        />
      )
    return (
      <pre data-stage-crash="">
        {error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : String(error)}
      </pre>
    )
  }
}

function ShellLite() {
  const platform = Platform.usePlatform()
  const me = useMe()
  const chat = useCurrentChat(platform, me.user.id)
  return (
    <RegistryContext key={chat.generation} value={chat.registry}>
      <ChatReact.Provider atoms={chat.atoms}>
        <Outlet />
      </ChatReact.Provider>
    </RegistryContext>
  )
}

interface Live {
  readonly ctx: Ctx
  readonly width: Size
  readonly height: Size
  readonly squeeze: boolean
}

/**
 * One story per stage document, so this state is module-level. The React Compiler treats a component declared
 * inside another function as if it closed over nothing, so the components below read only module scope.
 */
const stage: { story: Story | undefined; post: Post; fill: boolean; live: Live | undefined } = {
  story: undefined,
  post: () => undefined,
  fill: false,
  live: undefined,
}
const patched = new Map<string, unknown>()

/** The story is showing a state that throws to its route on purpose, so React's report of the caught error is not a finding. */
export const expectingThrow = () => (stage.story && stage.live ? expectsThrow(stage.story, stage.live.ctx) : false)

export function setPost(post: Post) {
  stage.post = post
}
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const snapshot = () => stage.live

function setLive(next: Live) {
  stage.live = next
  for (const listener of listeners) listener()
}

const px = (size: Size) => (size === "hug" ? undefined : `${size}px`)
const crashed = (message: string) => stage.post({ type: "crash", message })

function Body() {
  const state = useSyncExternalStore(subscribe, snapshot)
  return state ? stage.story?.render?.(state.ctx) : null
}

function Host() {
  const state = useSyncExternalStore(subscribe, snapshot)
  if (!state) return null
  const body = (
    <Suspense fallback={<div data-stage-suspended="" />}>
      <Body />
    </Suspense>
  )
  const expected = stage.story ? expectsThrow(stage.story, state.ctx) : false
  return (
    <div data-stage-artboard={stage.fill ? "fill" : "component"}>
      <div
        data-stage-root=""
        data-stage-width={state.width === "hug" ? "hug" : "fixed"}
        data-stage-height={state.height === "hug" ? "hug" : "fixed"}
        style={{ "--stage-width": px(state.width), "--stage-height": px(state.height) } as React.CSSProperties}
      >
        <Boundary key={JSON.stringify(state.ctx.values)} onCrash={crashed} expected={expected}>
          {state.squeeze && !stage.fill ? (
            <div data-stage-squeeze="">
              <div>{body}</div>
              <div data-stage-sibling="" />
            </div>
          ) : (
            body
          )}
        </Boundary>
      </div>
    </div>
  )
}

function Stage(props: { runtime: ReturnType<typeof Runtime.make>; ctx: Ctx }) {
  const ctx = props.ctx
  useEffect(() => {
    let gone = false
    const started = setTimeout(() => {
      stage.post({ type: "ready" })
      const run = stage.story?.play
      if (!run) return stage.post({ type: "played" })
      void Promise.resolve()
        .then(() => run(ctx, play))
        .catch((error: unknown) => {
          if (!gone)
            stage.post({
              type: "log",
              level: "error",
              text: `play: ${error instanceof Error ? error.message : String(error)}`,
            })
        })
        .finally(() => {
          if (!gone) stage.post({ type: "played" })
        })
    }, 250)
    return () => {
      gone = true
      clearTimeout(started)
    }
  }, [ctx])
  return (
    <Boundary onCrash={crashed}>
      <App runtime={props.runtime} />
    </Boundary>
  )
}

export function createController(options: {
  container: HTMLElement
  post: Post
  find: (params: StageParams) => Promise<Story | string>
  onSwitch: () => void
}) {
  const post = options.post
  const root = createRoot(options.container)
  let opened: string | undefined
  let current: StageParams | undefined
  let generation = 0
  let sequence = 0

  async function mount(story: Story, params: StageParams, ctx: Ctx) {
    resetStageClock()
    generation += 1
    const mine = generation
    const platform = {
      ...createMockPlatform({
        fetch: createMockFetch({
          handlers: story.api?.(ctx) ?? {},
          live: params.live === true,
          report: (request) => {
            if (mine === generation) post({ type: "request", ...request })
          },
        }),
        storage: {
          "theme.v1": params.theme,
          ...(params.uiSize && params.uiSize !== 16 ? { "appearance.ui-size.v1": params.uiSize } : {}),
          ...story.storage?.(ctx),
        },
      }),
      ...story.platform?.(ctx),
    } as Platform.Info
    const runtime = Runtime.make(platform)
    const queries = runtime.context.queryClient
    queries.setDefaultOptions({
      ...queries.getDefaultOptions(),
      queries: { ...queries.getDefaultOptions().queries, retry: false },
    })
    const path = story.route ? story.route(ctx) : typeof story.at === "function" ? story.at(ctx) : (story.at ?? "/")
    const router = runtime.router
    router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) })
    const routes = router.routesById as Record<string, { options: { component?: unknown } }>
    for (const [id, component] of patched) {
      const route = routes[id]
      if (route) route.options.component = component
    }
    patched.clear()
    if (story.render) {
      await router.load()
      if (mine !== generation) return
      const matches = router.state.matches
      const leaf = matches.at(-1)
      for (const match of matches) {
        if (match.routeId === "__root__") continue
        const route = routes[match.routeId]
        if (!route) continue
        patched.set(match.routeId, route.options.component)
        route.options.component = match === leaf ? Host : match.routeId === "/_authed/_shell" ? ShellLite : Outlet
      }
      for (const match of matches) {
        if (match.status !== "error") continue
        const error: unknown = match.error
        post({
          type: "crash",
          message: `The story's route (${path}) failed at ${match.routeId}: ${error instanceof Error ? `${error.name}: ${error.message}` : JSON.stringify(error)}`,
        })
      }
    }
    root.render(
      <StrictMode>
        <Stage key={mine} runtime={runtime} ctx={ctx} />
      </StrictMode>,
    )
  }

  const same = (left: StageParams, right: StageParams) =>
    left.theme === right.theme &&
    left.uiSize === right.uiSize &&
    left.live === right.live &&
    JSON.stringify(left.values) === JSON.stringify(right.values)

  function apply(story: Story, params: StageParams) {
    const previous = current
    current = params
    applyForce(params.force)
    const dark = params.theme === "dark"
    document.documentElement.classList.toggle("dark", dark)
    document.documentElement.style.colorScheme = dark ? "dark" : "light"
    const unchanged = previous !== undefined && same(previous, params)
    const ctx = unchanged && stage.live ? stage.live.ctx : ctxOf(story, params.values, params.theme)
    setLive({
      ctx,
      width: stage.fill ? "hug" : (params.width ?? story.width ?? "hug"),
      height: stage.fill ? "hug" : (params.height ?? story.height ?? "hug"),
      squeeze: params.squeeze,
    })
    if (unchanged) return
    if (previous !== undefined && isPure(story) && previous.theme === params.theme && previous.uiSize === params.uiSize)
      return
    void mount(story, params, ctx).catch((error: unknown) =>
      post({ type: "crash", message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }),
    )
  }

  return {
    fill: () => stage.fill,
    show: async (params: StageParams) => {
      sequence += 1
      const mine = sequence
      const id = `${params.route ? `route:${params.route}` : params.story}#${params.run}`
      if (id !== opened) {
        const found = await options.find(params)
        if (mine !== sequence) return
        generation += 1
        flushSync(() => root.render(null))
        toast.dismiss()
        window.scrollTo(0, 0)
        opened = id
        current = undefined
        stage.live = undefined
        options.onSwitch()
        if (typeof found === "string") {
          stage.story = undefined
          post({ type: "crash", message: found })
          root.render(<pre data-stage-crash="">{found}</pre>)
          return
        }
        stage.story = found
        stage.fill = found.route !== undefined || found.overlay === true
        document.documentElement.dataset["stageKind"] = stage.fill ? "fill" : "component"
      }
      if (stage.story) apply(stage.story, params)
    },
  }
}
