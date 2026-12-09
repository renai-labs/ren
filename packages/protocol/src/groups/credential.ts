import { OpenApi } from "effect/http-api"
import { Credential } from "@ren/schema/credential"
import { Mcp } from "../mcp.js"
import { Primitive } from "../primitive.js"

const secret = "A credential write puts a secret or its owner change in the model’s context."

export const CredentialGroup = Primitive.group(Credential.definition, "sdk", [
  Primitive.list(Credential.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List the secrets and app accounts you can use, by name, env name, owner and websites, never their values. Use it to check that a secret exists; people add and change secrets in Ren's settings.",
    }),
  ),
  Primitive.get(Credential.definition).annotateMerge(
    OpenApi.annotations({ description: "Return one secret or app account by ID, without its value." }),
  ),
  Primitive.create(Credential.definition).annotate(Mcp.Hidden, secret),
  Primitive.update(Credential.definition).annotate(Mcp.Hidden, secret),
  Primitive.action(Credential.definition, "rotate", { invalid: true }).annotate(Mcp.Hidden, secret),
  Primitive.action(Credential.definition, "move").annotate(Mcp.Hidden, secret),
  Primitive.action(Credential.definition, "copy").annotate(Mcp.Hidden, secret),
  Primitive.action(Credential.definition, "remove").annotate(Mcp.Hidden, secret),
])
