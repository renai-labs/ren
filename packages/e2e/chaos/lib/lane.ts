export * as Lane from "./lane.js"

export const make = <A extends { readonly dispose: () => Promise<unknown> }>(start: () => Promise<A>) => {
  const state = { running: undefined as A | undefined, isClean: true, last: Promise.resolve() }
  const stop = async () => {
    const running = state.running
    state.running = undefined
    await running?.dispose()
  }
  return {
    stop: () => state.last.then(stop),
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
