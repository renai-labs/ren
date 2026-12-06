import { OpenApi } from "effect/http-api"
import { Agent } from "@ren/schema/agent"
import { Primitive } from "../primitive.js"

export const AgentGroup = Primitive.group(Agent.definition, "sdk", [
  Primitive.list(Agent.definition).annotateMerge(
    OpenApi.annotations({
      description: "List the agents and subagents that a space can use, with their descriptions.",
    }),
  ),
  Primitive.get(Agent.definition).annotateMerge(
    OpenApi.annotations({
      description: "Return one agent with its instructions, model, max steps and permission rules.",
    }),
  ),
  Primitive.create(Agent.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Create an agent for a space, after a person's yes: a name in lowercase letters and digits joined by dashes, a description, and settings. Its instructions and permission rules add to the organization's and the space's, and the strictest permission wins. A subagent takes no chats or tasks; other agents call it, so its description must say when.",
    }),
  ),
  Primitive.update(Agent.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Change an agent's name, description or settings. Read it first and change only what a person asked.",
    }),
  ),
  Primitive.archive(Agent.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Archive an agent: its schedules pause, webhook requests to it are skipped, its open chats go on with Ren, and it leaves the factory. Say so and get a yes first.",
    }),
  ),
  Primitive.action(Agent.definition, "transferOwnership"),
])
