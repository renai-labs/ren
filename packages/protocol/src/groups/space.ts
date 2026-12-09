import { OpenApi } from "effect/http-api"
import { Space } from "@ren/schema/space"
import { Primitive } from "../primitive.js"

export const SpaceGroup = Primitive.group(Space.definition, "sdk", [
  Primitive.list(Space.definition).annotateMerge(
    OpenApi.annotations({ description: "List the spaces you are in, with their names and descriptions." }),
  ),
  Primitive.get(Space.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Return one space by ID or slug: its name, description, factory and machine settings. To explain what a space is set up to do, also read space_settings_get, agent_list, schedule_list and webhook_list, and describe only what you read.",
    }),
  ),
  Primitive.create(Space.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Create a shared space for a team or a client, after a person's yes. The person you act for joins it as its first member; add others with space_member_create.",
    }),
  ),
  Primitive.update(Space.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Change a space's name, description, icon, factory or machine settings. Read it first and change only what was asked. Show a factory change in words and save it after a yes; never change machine settings unless a person asks for exactly that.",
    }),
  ),
  Primitive.archive(Space.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Archive a space: its members lose access to its chats, tasks, Drive and secrets. Only on a clear ask, and never the organization's first space.",
    }),
  ),
  Primitive.action(Space.definition, "shutdown"),
])
