import { Artifacts } from "@ren/core/artifacts"
import {
  ArtifactConflictError,
  ArtifactFailedError,
  ArtifactInvalidError,
  ArtifactNotFoundError,
} from "@ren/brain-api/errors"
import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const BrainArtifactsHandler = HttpApiBuilder.group(RenApi, "artifacts", (handlers) =>
  Effect.gen(function* () {
    const artifacts = yield* Artifacts.Service
    return handlers
      .handle("artifacts.upload", (request) =>
        Effect.flatMap(CallingBrain, (caller) => artifacts.upload(caller, request.params.id)).pipe(
          Effect.catchTags({
            "Primitive.NotFound": (error) => Effect.fail(new ArtifactNotFoundError({ message: error.message })),
            "Primitive.Conflict": (error) => Effect.fail(new ArtifactConflictError({ message: error.message })),
            "Artifacts.Failed": (error) => Effect.fail(new ArtifactFailedError({ message: error.message })),
          }),
        ),
      )
      .handle("artifacts.status", (request) =>
        Effect.flatMap(CallingBrain, (caller) =>
          artifacts.status(caller, request.params.id, request.params.deploymentId),
        ).pipe(
          Effect.catchTag("Primitive.NotFound", (error) =>
            Effect.fail(new ArtifactNotFoundError({ message: error.message })),
          ),
        ),
      )
      .handle("artifacts.deploy", (request) =>
        Effect.flatMap(CallingBrain, (caller) => artifacts.deploy(caller, request.params.id, request.payload)).pipe(
          Effect.catchTags({
            "Primitive.NotFound": (error) => Effect.fail(new ArtifactNotFoundError({ message: error.message })),
            "Primitive.Conflict": (error) => Effect.fail(new ArtifactConflictError({ message: error.message })),
            "Primitive.Invalid": (error) => Effect.fail(new ArtifactInvalidError({ message: error.message })),
          }),
        ),
      )
      .handle("artifacts.read", (request) =>
        Effect.flatMap(CallingBrain, (caller) => artifacts.read(caller, request.params.id)).pipe(
          Effect.catchTag("Primitive.NotFound", (error) =>
            Effect.fail(new ArtifactNotFoundError({ message: error.message })),
          ),
        ),
      )
      .handle("artifacts.download", (request) =>
        Effect.flatMap(CallingBrain, (caller) => artifacts.download(caller, request.params.id)).pipe(
          Effect.catchTags({
            "Primitive.NotFound": (error) => Effect.fail(new ArtifactNotFoundError({ message: error.message })),
            "Artifacts.Failed": (error) => Effect.fail(new ArtifactFailedError({ message: error.message })),
          }),
        ),
      )
      .handle("artifacts.stop", (request) =>
        Effect.flatMap(CallingBrain, (caller) => artifacts.stop(caller, request.params.id, request.query)).pipe(
          Effect.catchTags({
            "Primitive.NotFound": (error) => Effect.fail(new ArtifactNotFoundError({ message: error.message })),
            "Primitive.Conflict": (error) => Effect.fail(new ArtifactConflictError({ message: error.message })),
            "Primitive.Invalid": (error) => Effect.fail(new ArtifactInvalidError({ message: error.message })),
          }),
        ),
      )
  }),
)
