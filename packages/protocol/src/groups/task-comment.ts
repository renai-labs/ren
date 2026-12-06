import { OpenApi } from "effect/http-api"
import { TaskComment } from "@ren/schema/task-comment"
import { Primitive } from "../primitive.js"

export const TaskCommentGroup = Primitive.group(TaskComment.definition, "sdk", [
  Primitive.create(TaskComment.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Comment on a task with a decision, a result or a blocker that people reading the task later should see. A comment is not a log of your commands.",
    }),
  ),
  Primitive.update(TaskComment.definition),
  Primitive.archive(TaskComment.definition),
])
