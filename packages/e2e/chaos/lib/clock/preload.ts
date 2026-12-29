const path = process.env.CHAOS_CLOCK_FILE
if (!path) throw new Error("CHAOS_CLOCK_FILE names no clock")

const offset = new Float64Array(Bun.mmap(path, { shared: true }).buffer, 0, 1)

const real = Date.now

const now = () => Math.floor(real() + (offset[0] ?? 0))

Date.now = now

// oxlint-disable-next-line no-restricted-globals -- `new Date(...)` keeps every form of its arguments
const construct: (target: DateConstructor, given: ReadonlyArray<unknown>, by: Function) => Date = Reflect.construct

globalThis.Date = new Proxy(Date, {
  apply: () => new Date(now()).toString(),
  construct: (target, given: ReadonlyArray<unknown>, by) => construct(target, given.length > 0 ? given : [now()], by),
})
