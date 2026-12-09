import { OpenApi } from "effect/http-api"
import { SpaceSettings } from "@ren/schema/space-settings"
import { Primitive } from "../primitive.js"

export const SpaceSettingsGroup = Primitive.group(SpaceSettings.definition, "sdk", [
  Primitive.get(SpaceSettings.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Return a space's settings: its instructions, model, default models, max steps, permission rules and references.",
    }),
  ),
  Primitive.update(SpaceSettings.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Change a space's instructions, model, default models, max steps, permission rules or references. Read them first and change only what a person asked; show a new instruction line before you add it. Never loosen a permission rule on your own.",
    }),
  ),
])
