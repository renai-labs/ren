export * as FolderSearch from "./folder-search.js"

import { Routing } from "./routing.js"

export const Search = Routing.search({ folder: Routing.text, file: Routing.text })

export const at = (file: string | undefined, folder = file?.slice(0, file.lastIndexOf("/") + 1)) => ({
  folder: folder || undefined,
  file,
})
