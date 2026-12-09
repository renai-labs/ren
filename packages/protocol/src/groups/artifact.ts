import { OpenApi } from "effect/http-api"
import { Artifact } from "@ren/schema/artifact"
import { Mcp } from "../mcp.js"
import { Primitive } from "../primitive.js"

export const ArtifactGroup = Primitive.group(Artifact.definition, "sdk", [
  Primitive.list(Artifact.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List the artifacts of your spaces or one space, with their links and status. Read, update and stop one with the Ren artifact tools.",
    }),
  ),
  Primitive.get(Artifact.definition).annotate(
    Mcp.Hidden,
    "An agent reads an artifact with the Ren artifact_read tool, which publishes it too.",
  ),
  Primitive.update(Artifact.definition).annotate(
    Mcp.Hidden,
    "A person renames an artifact in the app; an agent names one with the Ren artifact_create or artifact_update tool.",
  ),
  Primitive.archive(Artifact.definition).annotate(
    Mcp.Hidden,
    "A person archives an artifact in the app; an agent stops one with the Ren artifact_delete tool.",
  ),
])
