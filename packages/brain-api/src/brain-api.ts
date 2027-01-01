import { Brain } from "@ren/schema/brain"
import { Bundle } from "@ren/schema/bundle"
import { Hand } from "@ren/schema/hand"
import { Packages } from "@ren/schema/packages"
import { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionNote } from "@ren/schema/session-note"
import { Schema, Struct } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import {
  BrainRejectedError,
  ForbiddenError,
  ModelsNotConfiguredError,
  SessionNotStartedError,
  SyncUnavailableError,
} from "./errors.js"

export const brainTokenHeader = "ren-host-token"

export const StartBody = Session.StartInput.mapFields((fields) => ({
  ...fields,
  directory: Schema.optionalKey(
    Hand.Directory.annotate({
      description: "The session’s directory on its hand. Only a session with a hand has one.",
    }),
  ),
})).annotate({ identifier: "Brain.StartBody" })
export type StartBody = typeof StartBody.Type

const SendBody = Session.SendInput.mapFields(Struct.omit(["sessionId"])).annotate({ identifier: "Brain.SendBody" })

export const SetModelBody = Schema.Struct({ model: Schema.NullOr(Session.Model) }).annotate({
  identifier: "Brain.SetModelBody",
})

export interface State extends Schema.Schema.Type<typeof State> {}
export const State = Schema.Struct({
  brain: Brain.ID,
  generation: Schema.Int,
  version: Schema.String,
  isOpen: Schema.Boolean,
  holders: Schema.Int,
  waitingSince: Schema.NullOr(Schema.DateTimeUtc),
  nextReconcileAt: Schema.NullOr(Schema.DateTimeUtc),
  pulledAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)).annotate({
    description:
      "When the brain last reached Ren with a pull; null before the first one. Ren makes a booted brain ready only after it, so a brain that cannot reach Ren is not ready. An older brain leaves it out.",
  }),
}).annotate({ identifier: "Brain.State" })

export const UpdateBody = Schema.Struct({
  bundles: Schema.Array(Bundle.Download).annotate({
    description: "The current bundles, the dependencies first, each with a link that downloads it.",
  }),
  steps: Schema.optionalKey(
    Schema.Array(Packages.Step).annotate({
      description:
        "Commands that bring the machine to its template’s new config in place, in order: package installs and build commands. They run before the bundles unpack.",
    }),
  ),
  image: Schema.optionalKey(Schema.String).annotate({
    description:
      "The image that the machine counts as before these steps. A step that ran for it does not run again, unless the machine could not note that it ended, such as after a crash. For another image, all steps run.",
  }),
}).annotate({ identifier: "Brain.UpdateBody" })

export const Synced = Schema.Struct({ drained: Schema.Boolean }).annotate({ identifier: "Brain.Synced" })

export const StopReason = Schema.Literals(["shutdown", "move"]).annotate({ identifier: "Brain.StopReason" })
export type StopReason = typeof StopReason.Type

export interface Stopped extends Schema.Schema.Type<typeof Stopped> {}
export const Stopped = Schema.Struct({
  ...Synced.fields,
  interrupted: Schema.optionalKey(Schema.Array(Session.ID)).annotate({
    description: "The root chats whose turn this stop cut off. An older brain leaves it out.",
  }),
}).annotate({ identifier: "Brain.Stopped" })
export type Synced = typeof Synced.Type

export interface Held extends Schema.Schema.Type<typeof Held> {}
export const Held = Schema.Struct({
  heldSince: Schema.DateTimeUtcFromString.annotate({
    description:
      "When this hold began. A later time than the first answer for the same move means that the hold was broken in between, so the chat may have worked.",
  }),
  wasRunning: Schema.Boolean,
  stoppedCommands: Schema.Int,
}).annotate({ identifier: "Brain.Held" })

const BrainGroup = HttpApiGroup.make("brain")
  .add(
    HttpApiEndpoint.post("brain.start", "/ren/sessions", {
      payload: StartBody,
      success: Session.Started,
      error: [ForbiddenError, BrainRejectedError, ModelsNotConfiguredError, SyncUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.start",
        summary: "Start a session",
        description: "Create or reconfigure a session, optionally submitting an initial message.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.send", "/ren/sessions/:id/messages", {
      params: { id: Session.ID },
      payload: SendBody,
      success: Session.Accepted,
      error: [
        ForbiddenError,
        BrainRejectedError,
        SessionNotStartedError,
        ModelsNotConfiguredError,
        SyncUnavailableError,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.send",
        summary: "Send a message",
        description: "Accept a message for a started session, deduplicated by message ID.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("brain.setModel", "/ren/sessions/:id/model", {
      params: { id: Session.ID },
      payload: SetModelBody,
      error: [
        ForbiddenError,
        BrainRejectedError,
        SessionNotStartedError,
        ModelsNotConfiguredError,
        SyncUnavailableError,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.setModel",
        summary: "Set a session’s model",
        description:
          "Set the model of a started session, or clear it with null to use the model its settings give. The model must be in the brain’s model list.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.wake", "/ren/wake").annotateMerge(
      OpenApi.annotations({
        identifier: "brain.wake",
        summary: "Wake the brain",
        description:
          "Ren calls this first after it resumes a paused brain. The brain drops its cached model keys, pulls and syncs, then answers, also when the pull or the sync failed.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.update", "/ren/update", {
      payload: UpdateBody,
      error: BrainRejectedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.update",
        summary: "Update Ren's code on the machine",
        description:
          "Ren calls this after it resumes a machine whose bundles are older than the current ones. The machine downloads and unpacks the bundles it lacks, restarts the executor when its version changed, and the brain restarts after it answers when its own version changed.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.pull", "/ren/pull", { success: HttpApiSchema.Accepted }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.pull",
        summary: "Ask the brain to pull",
        description:
          "Ren calls this after a change that a brain must see at once. The call carries no data: the brain answers at once and pulls. A call during a pull makes one more pull after it.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.sync", "/ren/sync", { success: Synced }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.sync",
        summary: "Sync the host's sessions",
        description:
          "Upload each session that changed to Ren until none needs a pass or a deadline occurs. `drained` is false when a session still needs a pass, or when the host has no Ren URL.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.stop", "/ren/stop", {
      query: { reason: Schema.optionalKey(StopReason) },
      success: Stopped,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.stop",
        summary: "Stop the brain",
        description:
          "Ren calls this before it destroys or replaces the brain’s machine. The brain refuses new turns and Chat API changes, interrupts every turn, and syncs its sessions to Ren. After `shutdown`, the default, no turn continues; after `move`, each interrupted turn continues on the next machine. `drained` is false when a session did not sync. A second call gives the same answer. A brain that does not have this call answers 404.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.holdSession", "/ren/sessions/:id/hold", {
      params: { id: Session.ID },
      payload: Schema.Struct({ moveId: SessionFiles.MoveID, forMs: Schema.Int }),
      success: Held,
      error: BrainRejectedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.holdSession",
        summary: "Stop a chat while it moves",
        description:
          "Stops the turn and every command of the chat and its subagents, closes its connection to its hand and refuses its messages. It ends by itself after `forMs`. The same move again only makes it longer.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("brain.releaseSession", "/ren/sessions/:id/release", {
      params: { id: Session.ID },
      payload: Schema.Struct({ moveId: SessionFiles.MoveID, note: Schema.NullOr(SessionNote.Pending) }),
      success: HttpApiSchema.NoContent,
      error: [BrainRejectedError, ModelsNotConfiguredError, SyncUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.releaseSession",
        summary: "Give a chat back after its move",
        description:
          "Ends the hold of this move, reads the chat’s hand from Ren, adds the note once and continues a turn that the hold stopped. Without a hold it only adds the note.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("brain.state", "/ren/state", { success: State }).annotateMerge(
      OpenApi.annotations({
        identifier: "brain.state",
        summary: "Read the host's state",
        description: "Read the brain’s identity, version and activity without opening the harness.",
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "brain" }))

export const BrainApi = HttpApi.make("brain")
  .add(BrainGroup)
  .annotateMerge(
    OpenApi.annotations({
      title: "Ren Brain API",
      version: "0.0.0",
      description: "Internal API that Ren calls and a brain serves.",
    }),
  )

export const ObjectApi = HttpApi.make("brain-object").add(
  HttpApiGroup.make("object").add(
    HttpApiEndpoint.post("object.erase", "/ren/erase", {
      payload: Schema.Struct({ nextGeneration: Schema.Int }),
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "object.erase",
        summary: "Delete what a brain on Cloudflare stored",
        description:
          "Only a brain that is a Durable Object serves this. It ends the brain of the old generation, deletes its storage and keeps the next generation. An object that has this generation or a newer one deletes nothing.",
      }),
    ),
  ),
)
