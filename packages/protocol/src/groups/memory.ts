import { Memory } from "@ren/schema/memory"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

const scope = `Pass spaceId for a space’s memory; omit it for the organization’s memory. \`${Memory.root}\` is the root file that every chat in scope gets in its context.`

export const MemoryGroup = HttpApiGroup.make("memory")
  .add(
    Primitive.described(
      HttpApiEndpoint.get("memory.list", "/memory", {
        query: Memory.ListInput,
        success: Schema.Array(Memory.Path),
        error: NotFoundError,
      }),
      "List memory files",
      `List the file paths of a memory. ${scope}`,
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("memory.read", "/memory/file", {
        query: Memory.PathInput,
        success: Memory.File,
        error: NotFoundError,
      }),
      "Read a memory file",
      `Return the whole content of one memory file. ${scope}`,
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.put("memory.write", "/memory/file", {
        payload: Memory.WriteInput,
        success: HttpApiSchema.NoContent,
        error: [NotFoundError, ForbiddenError, InvalidRequestError, ConflictError],
      }),
      "Write a memory file",
      `Create a memory file or replace its whole content. Pass mode create to fail instead of replacing a file that exists. Keep each fact to one short line and each file on one topic; prefer an edit for a small change. ${scope}`,
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.patch("memory.edit", "/memory/file", {
        payload: Memory.EditInput,
        success: Memory.File,
        error: [NotFoundError, ForbiddenError, InvalidRequestError],
      }),
      "Edit a memory file",
      `Replace exact text in a memory file and return the new content. oldString must occur once unless replaceAll is set. ${scope}`,
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.delete("memory.delete", "/memory/file", {
        query: Memory.PathInput,
        success: HttpApiSchema.NoContent,
        error: [NotFoundError, ForbiddenError],
      }),
      "Delete a memory file",
      `Delete one memory file. ${scope}`,
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "memory" }))
