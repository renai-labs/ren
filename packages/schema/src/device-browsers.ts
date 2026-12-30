export * as DeviceBrowsers from "./device-browsers.js"

import { Schema, SchemaTransformation } from "effect"

const maximumLength = 40

const maximumCount = 5

// oxlint-disable-next-line ren/no-comments -- The computer says how its browsers are called, and other people read it. An invisible character could change how the text around a name reads. browse calls a browser “Chrome on <computer>” by itself; the name of the computer is nobody's business.
const clean = (names: ReadonlyArray<string>) =>
  [
    ...new Set(
      names.flatMap((name) => {
        const text = name
          .replaceAll(/\s+/gu, " ")
          .replaceAll(/\p{C}/gu, "")
          .trim()
          .replace(/ on .*$/u, "")
        const short = text
          .slice(0, maximumLength)
          .replace(/\p{Cs}$/u, "")
          .trim()
        return short ? [short] : []
      }),
    ),
  ].slice(0, maximumCount)

export const Names = Schema.Array(Schema.String)
  .pipe(
    Schema.decode(
      SchemaTransformation.transform<ReadonlyArray<string>, ReadonlyArray<string>>({ decode: clean, encode: clean }),
    ),
  )
  .annotate({
    identifier: "DeviceBrowsers.Names",
    description: "The browsers that are connected to browse, such as Chrome. A name that cannot be shown is left out.",
  })

const joined = new Intl.ListFormat("en-GB", { type: "conjunction" })

export const phrase = (names: ReadonlyArray<string>) => (names.length > 0 ? joined.format(names) : "your browser")
