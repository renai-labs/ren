import { OpenApi } from "effect/http-api"
import { Task } from "@ren/schema/task"
import { Primitive } from "../primitive.js"

export const TaskGroup = Primitive.group(Task.definition, "sdk", [
  Primitive.list(Task.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List tasks across your spaces or in one space, filtered by status, agent, owner, label or `search` (title, description, labels and number). Check for an existing task before you create one.",
    }),
  ),
  Primitive.get(Task.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Return one task by its ID or its number, such as REN-12: its status, assignees, description, parent, labels and review state.",
    }),
  ),
  Primitive.create(Task.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Create a task to track work on a space's board. Creating never starts it: assign an agent with task_assign. Write the title as the outcome, and the description so that someone who never saw this chat can do the work. Read the ren-tasks skill first.",
    }),
  ),
  Primitive.update(Task.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Change a task's title, description, status, priority, labels, parent or space. Change only what the work or a person calls for.",
    }),
  ),
  Primitive.archive(Task.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Archive a task: it leaves Tasks, and its linked threads stop reaching it. Only when a person asks; finish done work with task_finish instead.",
    }),
  ),
  Primitive.action(Task.definition, "assign", { invalid: true }).annotateMerge(
    OpenApi.annotations({
      description:
        "Assign a task to an agent, a person, or both. A newly assigned agent starts at once. In a factory, hand a task off by assigning the next agent the factory allows.",
    }),
  ),
  Primitive.action(Task.definition, "start").annotateMerge(
    OpenApi.annotations({ description: "Start the task's agent again, in a new chat or its last one." }),
  ),
  Primitive.action(Task.definition, "review").annotateMerge(
    OpenApi.annotations({
      description:
        "Stop and ask a person to decide: the task shows under Needs review with your reason. Say plainly what they must decide and what happens after they approve.",
    }),
  ),
  Primitive.action(Task.definition, "finish", { invalid: true }).annotateMerge(
    OpenApi.annotations({
      description:
        "Mark a task done when the work is finished and nobody needs to decide. In a factory, only an agent allowed to finish may.",
    }),
  ),
])
