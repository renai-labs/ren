import { expect, test } from "bun:test"
import { Machine } from "@ren/schema/machine"
import { Schema } from "effect"
import { HandApi } from "../src/hand-api.js"

test("hello names its machine environmentId on the wire, as an executor and a brain of another version do", () => {
  const id = Machine.ID.create()
  const wire = { protocol: HandApi.protocol, version: "0.0.0", environmentId: id, os: "linux", arch: "x64" }
  const hello = Schema.decodeUnknownSync(HandApi.Hello)(wire)
  expect(hello.machineId).toBe(id)
  expect<object>(Schema.encodeSync(HandApi.Hello)(hello)).toEqual(wire)
})
