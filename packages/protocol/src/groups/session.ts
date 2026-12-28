import { Session } from "@ren/schema/session"
import { Mcp } from "../mcp.js"
import { Primitive } from "../primitive.js"

export const SessionGroup = Primitive.group(Session.definition, "sdk", [
  Primitive.list(Session.definition),
  Primitive.get(Session.definition),
  Primitive.create(Session.definition),
  Primitive.archive(Session.definition),
  Primitive.action(Session.definition, "assign", { invalid: true }).annotate(
    Mcp.Hidden,
    "A person chooses who answers in a chat; an agent never hands over its own.",
  ),
])
