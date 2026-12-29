export * as Lane from "./lane.js"

// oxlint-disable-next-line ren/no-comments -- One lane for many cases. A case that fails can leave its fault behind, so the next case gets a new lane.
export const make = <A extends { readonly dispose: () => Promise<unknown> }>(start: () => Promise<A>) => {
  const state = { running: undefined as A | undefined, isClean: true, last: Promise.resolve() }
  const stop = async () => {
    const running = state.running
    state.running = undefined
    await running?.dispose()
  }
  return {
    stop: () => state.last.then(stop),
    // oxlint-disable-next-line ren/no-comments -- A case that the runner gave up can still run, so the next one waits for its end: two never start a lane at one time.
    use: (body: (lane: A) => Promise<unknown>) => {
      const run = state.last.then(async () => {
        if (!state.isClean) await stop()
        state.isClean = false
        const running = (state.running ??= await start())
        await body(running)
        state.isClean = true
      })
      state.last = run.catch(() => undefined)
      return run
    },
  }
}
