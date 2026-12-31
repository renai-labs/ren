export * as Replacements from "./replacements.js"

interface Replacement {
  readonly original: string
  readonly shown: string
}

export const make = (discardOwnRecords: () => void) => {
  const replacements = new Map<Text, Replacement>()

  const write = (text: Text, data: string) => {
    if (text.data === data) return
    text.data = data
    discardOwnRecords()
  }

  const restore = (text: Text) => {
    const replacement = replacements.get(text)
    replacements.delete(text)
    if (replacement && text.data === replacement.shown) write(text, replacement.original)
  }

  return {
    readText: (text: Text) => replacements.get(text)?.original ?? text.data,
    isReplaced: (text: Text) => replacements.has(text),
    replace: (text: Text, after: string) => {
      const original = replacements.get(text)?.original ?? text.data
      const leading = original.length - original.trimStart().length
      const shown = `${original.slice(0, leading)}${after}${original.slice(original.trimEnd().length)}`
      replacements.set(text, { original, shown })
      write(text, shown)
    },
    restore,
    forget: (text: Text) => replacements.delete(text),
    restoreExcept: (kept: ReadonlySet<Text>) => {
      for (const text of replacements.keys()) if (!kept.has(text)) restore(text)
    },
  }
}
