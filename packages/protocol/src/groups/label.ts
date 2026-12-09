import { OpenApi } from "effect/http-api"
import { Label } from "@ren/schema/label"
import { Primitive } from "../primitive.js"

export const LabelGroup = Primitive.group(Label.definition, "sdk", [
  Primitive.list(Label.definition).annotateMerge(
    OpenApi.annotations({
      description: "List the organization's task labels. Labels that start with `ren-` are Ren's own.",
    }),
  ),
  Primitive.create(Label.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Create a task label for the whole organization, only when a person asks. A name can't start with `ren-`.",
    }),
  ),
  Primitive.update(Label.definition),
  Primitive.archive(Label.definition),
])
