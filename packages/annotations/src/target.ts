export * as Target from "./target.js"

import { Schema } from "effect"
import { Route } from "./route.js"

export { describe } from "./description.js"

const text = (maximumLength: number) => Schema.String.check(Schema.isMaxLength(maximumLength))

export const Parent = Schema.Struct({
  role: text(60),
  label: text(120),
  stableId: Schema.optionalKey(text(120)),
})
export type Parent = typeof Parent.Type

export const Source = Schema.Struct({
  component: Schema.optionalKey(text(120)),
  file: Schema.optionalKey(text(500)),
  line: Schema.optionalKey(Schema.Int),
})
export type Source = typeof Source.Type

export const Info = Schema.Struct({
  route: text(Route.maximumLength),
  role: text(60),
  label: text(120),
  stableId: Schema.optionalKey(text(120)),
  isRepeated: Schema.optionalKey(Schema.Boolean),
  parent: Schema.optionalKey(Parent),
  selector: Schema.optionalKey(text(500)),
  source: Schema.optionalKey(Source),
})
export type Info = typeof Info.Type
