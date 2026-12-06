import { OpenApi } from "effect/http-api"
import { TaskActivity } from "@ren/schema/task-activity"
import { Primitive } from "../primitive.js"

export const TaskActivityGroup = Primitive.group(TaskActivity.definition, "sdk", [
  Primitive.list(TaskActivity.definition).annotateMerge(
    OpenApi.annotations({ description: "Read a task's timeline, newest first: its changes, comments and chats." }),
  ),
])
