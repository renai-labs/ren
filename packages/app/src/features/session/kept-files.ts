export * as KeptFiles from "./kept-files.js"

const shown = 5

export const nameOf = (files: ReadonlyArray<string>) =>
  files.length > shown + 1 ? `${files.slice(0, shown).join(", ")} and ${files.length - shown} more` : files.join(", ")
