export * as Setting from "./setting.js"

import { Config, Option } from "effect"

// oxlint-disable-next-line ren/no-comments -- A setting with a new name. The new one wins; the old one is read until every deployment has the new name. A wrong value under the new name is an error, and never falls back.
export const renamed = <A>(
  names: { readonly name: string; readonly old: string },
  read: (name: string) => Config.Config<A>,
) =>
  Config.option(read(names.name)).pipe(
    Config.flatMap(Option.match({ onNone: () => read(names.old), onSome: Config.succeed })),
  )
