import { expect, test } from "bun:test"
import { Machine } from "@ren/schema/machine"
import { Schema } from "effect"
import { HandApi } from "../src/hand-api.js"
import { HandToken } from "../src/hand-token.js"

test("hello of an executor from before the machine ids decodes, and a new one still says its old id", () => {
  const id = Machine.ID.create()
  const old = {
    protocol: HandApi.protocol,
    version: "0.0.0",
    environmentId: HandToken.oldId(id),
    os: "linux",
    arch: "x64",
  }
  const hello = Schema.decodeUnknownSync(HandApi.Hello)(old)
  expect(hello.machineId).toBeUndefined()
  expect<object>(Schema.encodeSync(HandApi.Hello)({ ...hello, machineId: id })).toEqual({ ...old, machineId: id })
})
