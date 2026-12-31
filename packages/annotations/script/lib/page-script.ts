export * as PageScript from "./page-script.js"

import { fileURLToPath } from "node:url"

const notice = `/*! Contains react-grab and bippy, Copyright (c) 2024-2025 Aiden Bai, and dom-accessibility-api, Copyright (c) 2020 Sebastian Silbermann. MIT License: https://opensource.org/license/mit */`

export const build = async () => {
  const result = await Bun.build({
    entrypoints: [fileURLToPath(new URL("../../src/page-main.ts", import.meta.url))],
    target: "browser",
    format: "iife",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  })
  const bundle = (await Promise.all(result.outputs.map((output) => output.text()))).join("").trim()
  const code = bundle.replaceAll(/[^\p{ASCII}]/gu, (character) =>
    Array.from({ length: character.length }, (_, index) => character.charCodeAt(index))
      .map((unit) => String.raw`\u${unit.toString(16).padStart(4, "0")}`)
      .join(""),
  )
  if (/<(?:\/script|script|!--)/i.test(code)) throw new Error("The page script cannot be inlined in HTML")
  const source = `${notice}\nif(window.parent!==window){${code}}`
  return `export const pageScript: string = ${JSON.stringify(source)}\n`
}
