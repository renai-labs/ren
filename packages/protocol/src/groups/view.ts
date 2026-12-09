import { OpenApi } from "effect/http-api"
import { View } from "@ren/schema/view"
import { Primitive } from "../primitive.js"

export const ViewGroup = Primitive.group(View.definition, "sdk", [
  Primitive.list(View.definition),
  Primitive.create(View.definition).annotateMerge(
    OpenApi.annotations({ description: "Save a filtered view of tasks, only when a person asks for one." }),
  ),
  Primitive.update(View.definition),
  Primitive.archive(View.definition),
])
