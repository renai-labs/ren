export * as Setting from "./setting.js"

import { Config, Option } from "effect"

export const renamed = <A>(
  names: { readonly name: string; readonly old: string },
  read: (name: string) => Config.Config<A>,
) =>
  Config.option(read(names.name)).pipe(
    Config.flatMap(Option.match({ onNone: () => read(names.old), onSome: Config.succeed })),
  )
