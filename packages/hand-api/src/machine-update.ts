export * as MachineUpdate from "./machine-update.js"

import { Bundle } from "@ren/schema/bundle"
import { Packages } from "@ren/schema/packages"
import { Schema } from "effect"

export interface Input extends Schema.Schema.Type<typeof Input> {}
export const Input = Schema.Struct({
  parts: Schema.Array(Bundle.Download),
  steps: Schema.Array(Packages.Step),
  image: Schema.optionalKey(Schema.String).annotate({
    description:
      "The image that the machine counts as before these steps. A step that ran for it does not run again, unless the machine could not note that it ended, such as after a crash. For another image, all steps run.",
  }),
}).annotate({ identifier: "Executor.UpdateInput" })
