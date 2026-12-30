import { Device } from "@ren/schema/device"
import { Mcp } from "../mcp.js"
import { Primitive } from "../primitive.js"

const person = "Only a person changes who can use a device, so an agent has no tool for it."

export const DeviceGroup = Primitive.group(Device.definition, "sdk", [
  Primitive.list(Device.definition),
  Primitive.get(Device.definition),
  Primitive.update(Device.definition).annotate(Mcp.Hidden, person),
  Primitive.archive(Device.definition).annotate(Mcp.Hidden, person),
])
