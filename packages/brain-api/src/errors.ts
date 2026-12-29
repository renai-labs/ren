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

export class HandNotFoundError extends Schema.TaggedError<HandNotFoundError>()(
  "EnvironmentNotFoundError",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {
  override readonly [ErrorReporter.ignore] = true
}

export class HandUnavailableError extends Schema.TaggedError<HandUnavailableError>()(
  "EnvironmentUnavailableError",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

export class HandStartingError extends Schema.TaggedError<HandStartingError>()(
  "EnvironmentStartingError",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {
  override readonly [ErrorReporter.ignore] = true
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
