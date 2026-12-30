import { ErrorReporter, Schema } from "effect"

export class ForbiddenError extends Schema.TaggedError<ForbiddenError>()(
  "ForbiddenError",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class BrainRejectedError extends Schema.TaggedError<BrainRejectedError>()(
  "BrainRejectedError",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class SessionNotStartedError extends Schema.TaggedError<SessionNotStartedError>()(
  "SessionNotStartedError",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class StaleUploadError extends Schema.TaggedError<StaleUploadError>()(
  "StaleUploadError",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class ModelsNotConfiguredError extends Schema.TaggedError<ModelsNotConfiguredError>()(
  "ModelsNotConfiguredError",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class ModelsUnavailableError extends Schema.TaggedError<ModelsUnavailableError>()(
  "ModelsUnavailableError",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

export class EnvironmentNotFoundError extends Schema.TaggedError<EnvironmentNotFoundError>()(
  "EnvironmentNotFoundError",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class EnvironmentUnavailableError extends Schema.TaggedError<EnvironmentUnavailableError>()(
  "EnvironmentUnavailableError",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

export class EnvironmentStartingError extends Schema.TaggedError<EnvironmentStartingError>()(
  "EnvironmentStartingError",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class HandNotFoundError extends Schema.TaggedError<HandNotFoundError>()(
  "HandNotFoundError",
  {
    message: Schema.String,
    reason: Schema.Literals(["noHand", "typeRemoved", "deviceRemoved", "spaceRemoved"]),
    name: Schema.NullOr(Schema.String),
  },
  { httpApiStatus: 404 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class HandStartingError extends Schema.TaggedError<HandStartingError>()(
  "HandStartingError",
  { message: Schema.String, since: Schema.DateTimeUtc },
  { httpApiStatus: 503 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class HandFailedError extends Schema.TaggedError<HandFailedError>()(
  "HandFailedError",
  {
    message: Schema.String,
    reason: Schema.Literals(["failed", "capacity"]),
    retryAt: Schema.NullOr(Schema.DateTimeUtc),
  },
  { httpApiStatus: 503 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class HandOfflineError extends Schema.TaggedError<HandOfflineError>()(
  "HandOfflineError",
  { message: Schema.String, name: Schema.String, since: Schema.DateTimeUtc },
  { httpApiStatus: 503 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class SessionMovingError extends Schema.TaggedError<SessionMovingError>()(
  "SessionMovingError",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class MoveRefusedError extends Schema.TaggedError<MoveRefusedError>()(
  "MoveRefusedError",
  {
    message: Schema.String,
    reason: Schema.Literals([
      "agentMovesOff",
      "noPerson",
      "notInMenu",
      "deviceOnline",
      "noCheckpoint",
      "toDevice",
      "ambiguous",
      "running",
    ]),
  },
  { httpApiStatus: 422 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class LinkRefusedError extends Schema.TaggedError<LinkRefusedError>()(
  "LinkRefusedError",
  { message: Schema.String, reason: Schema.Literals(["tooLarge", "driveFull", "notFound", "notAllowed"]) },
  { httpApiStatus: 422 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export const legacyHandError = (
  error:
    | HandNotFoundError
    | HandStartingError
    | HandFailedError
    | HandOfflineError
    | SessionMovingError
    | ForbiddenError
    | GenerationRetiredError,
) => {
  switch (error._tag) {
    case "HandNotFoundError":
      return new EnvironmentNotFoundError({ message: error.message })
    // oxlint-disable-next-line ren/no-comments -- A brain from before moves asks again for a hand that starts. After the switch it gets the new one.
    case "SessionMovingError":
    case "HandStartingError":
      return new EnvironmentStartingError({ message: error.message })
    case "HandFailedError":
    case "HandOfflineError":
      return new EnvironmentUnavailableError({ message: error.message })
    case "ForbiddenError":
    case "GenerationRetiredError":
      return error
  }
}

export class SyncUnavailableError extends Schema.TaggedError<SyncUnavailableError>()(
  "SyncUnavailableError",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

export class UnauthorizedError extends Schema.TaggedError<UnauthorizedError>()(
  "UnauthorizedError",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class GenerationRetiredError extends Schema.TaggedError<GenerationRetiredError>()(
  "GenerationRetiredError",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class ArtifactNotFoundError extends Schema.TaggedError<ArtifactNotFoundError>()(
  "ArtifactNotFoundError",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class ArtifactConflictError extends Schema.TaggedError<ArtifactConflictError>()(
  "ArtifactConflictError",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class ArtifactInvalidError extends Schema.TaggedError<ArtifactInvalidError>()(
  "ArtifactInvalidError",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class ArtifactFailedError extends Schema.TaggedError<ArtifactFailedError>()(
  "ArtifactFailedError",
  { message: Schema.String },
  { httpApiStatus: 502 },
) {}
