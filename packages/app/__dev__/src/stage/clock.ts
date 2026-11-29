/**
 * The stage's clock starts at the moment the fixtures were recorded and then runs normally. Without this,
 * "due tomorrow" becomes "overdue" a day later and every date-ranged request stops matching its fixture.
 */
export const recordedAt = "2026-11-28T09:30:00.000Z"

const RealDate = Date
const offset = RealDate.parse(recordedAt) - RealDate.now()

class StageDate extends RealDate {
  constructor(...values: ReadonlyArray<unknown>) {
    if (values.length === 0) super(RealDate.now() + offset)
    else super(...(values as [number]))
  }

  static override now() {
    return RealDate.now() + offset
  }
}

if (!new URLSearchParams(window.location.search).has("realtime")) globalThis.Date = StageDate as DateConstructor
