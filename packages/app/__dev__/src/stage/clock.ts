/**
 * The stage's clock starts at the moment the fixtures were recorded and then runs normally. Without this,
 * "due tomorrow" becomes "overdue" a day later and every date-ranged request stops matching its fixture.
 */
export const recordedAt = "2026-11-28T09:30:00.000Z"

const RealDate = Date
const offset = RealDate.parse(recordedAt) - RealDate.now()
let elapsed = 0

export function advanceStageClock(ms: number) {
  elapsed += ms
}

export function resetStageClock() {
  elapsed = 0
}

class StageDate extends RealDate {
  constructor(...values: ReadonlyArray<unknown>) {
    if (values.length === 0) super(StageDate.now())
    else super(...(values as [number]))
  }

  static override now() {
    return RealDate.now() + offset + elapsed
  }
}

if (!new URLSearchParams(window.location.search).has("realtime")) globalThis.Date = StageDate as DateConstructor
