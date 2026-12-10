import { AppProfile } from "@ren/schema/app-profile"
import { Session } from "@ren/schema/session"
import { Space } from "@ren/schema/space"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, NotFoundError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

const errors = [NotFoundError, ForbiddenError, ConflictError]

export const AppProfileGroup = Primitive.group(AppProfile.definition, "sdk", [
  Primitive.list(AppProfile.definition),
  Primitive.get(AppProfile.definition),
  Primitive.create(AppProfile.definition),
  Primitive.update(AppProfile.definition),
  Primitive.described(
    HttpApiEndpoint.post("app-profile.access", "/app-profiles/:id/access", {
      params: { id: AppProfile.ID },
      payload: AppProfile.AccessInput,
      success: AppProfile.Info,
      error: errors,
    }),
    "Change the spaces of a shared profile",
    "Add or remove listed spaces, or share with every space. A member changes only spaces they belong to.",
  ),
  Primitive.action(AppProfile.definition, "link"),
  Primitive.described(
    HttpApiEndpoint.post("app-profile.promote", "/app-profiles/:id/promote", {
      params: { id: AppProfile.ID },
      payload: AppProfile.PromoteInput,
      success: AppProfile.Info,
      error: errors,
    }),
    "Share a private profile",
    "Turn your private profile into a shared one that lists one space. Its accounts and labels stay.",
  ),
])

export const AppProfileReachGroup = HttpApiGroup.make("app-profile-reach")
  .add(
    Primitive.described(
      HttpApiEndpoint.delete("app-profile.delete", "/app-profiles/:id", {
        params: { id: AppProfile.ID },
        success: AppProfile.Info,
        error: [NotFoundError, ForbiddenError],
      }),
      "Delete app profile",
      "Delete a profile and its credentials. Spaces that reached it stop using its accounts at once.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("session.profiles", "/sessions/:id/profiles", {
        params: { id: Session.ID },
        success: AppProfile.Reach,
        error: NotFoundError,
      }),
      "List the profiles a chat reaches",
      "Return the app profiles the chat can use, each with its items and their status.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("space.profiles", "/spaces/:id/profiles", {
        params: { id: Space.ID },
        success: AppProfile.Reach,
        error: NotFoundError,
      }),
      "List the profiles a new chat reaches",
      "Return the app profiles a new chat of the caller in this space can use, with their gaps.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("app.request-connect", "/apps/:app/request-connect", {
        params: { app: Schema.String },
        success: AppProfile.Connect,
        error: [NotFoundError, ForbiddenError],
      }),
      "Ask the person to connect an app",
      "Show the person a Connect button for an app (ID or slug) in your chat’s space. A profile with no gaps means the app is ready. Only an agent in a chat can call it.",
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "app-profile-reach" }))
