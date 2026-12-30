import { expect, test } from "bun:test"
import { Schema } from "effect"
import { DeviceBrowsers } from "../src/device-browsers.js"

const decode = Schema.decodeUnknownSync(DeviceBrowsers.Names)

test("a browser name from a computer is short, visible text without the name of the computer", () => {
  expect(
    decode([
      "Chrome on Ada’s MacBook",
      "Edge",
      "Chrome on Ada’s MacBook",
      "\u001b[2J‮evarB⁦\n\tBeta\u0000",
      "​\u0007 ",
      "x".repeat(500),
    ]),
  ).toEqual(["Chrome", "Edge", "[2JevarB Beta", "x".repeat(40)])
  expect(decode(Array.from({ length: 50 }, (_, index) => `Browser ${index}`))).toHaveLength(5)
})

test("the dialog names the browsers, or says your browser", () => {
  expect([[], ["Chrome"], ["Chrome", "Edge"], ["Chrome", "Edge", "Firefox"]].map(DeviceBrowsers.phrase)).toEqual([
    "your browser",
    "Chrome",
    "Chrome and Edge",
    "Chrome, Edge and Firefox",
  ])
})
