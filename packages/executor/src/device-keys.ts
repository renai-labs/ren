export * as DeviceKeys from "./device-keys.js"

const usagesFrom = (first: number, codes: ReadonlyArray<string>) =>
  codes.map((code, index): [string, number] => [code, first + index])

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")

const digits = "1234567890".split("").map((digit) => `Digit${digit}`)

const simulatorUsages: ReadonlyMap<string, number> = new Map([
  ...usagesFrom(
    0x04,
    letters.map((letter) => `Key${letter}`),
  ),
  ...usagesFrom(0x1e, digits),
  ...usagesFrom(0x28, ["Enter", "Escape", "Backspace", "Tab", "Space", "Minus", "Equal", "BracketLeft"]),
  ...usagesFrom(0x30, ["BracketRight", "Backslash"]),
  ...usagesFrom(0x33, ["Semicolon", "Quote", "Backquote", "Comma", "Period", "Slash", "CapsLock"]),
  ...usagesFrom(0x4a, ["Home", "PageUp", "Delete", "End", "PageDown", "ArrowRight", "ArrowLeft", "ArrowDown"]),
  ...usagesFrom(0x52, ["ArrowUp"]),
  ...usagesFrom(0xe0, ["ControlLeft", "ShiftLeft", "AltLeft", "MetaLeft"]),
  ...usagesFrom(0xe4, ["ControlRight", "ShiftRight", "AltRight", "MetaRight"]),
])

export const simulatorUsage = (code: string) => simulatorUsages.get(code)

const plain = "1234567890-=[]\\;'`,./"
const shifted = '!@#$%^&*()_+{}|:"~<>?'

const symbolCodes = [
  ...digits,
  "Minus",
  "Equal",
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "Semicolon",
  "Quote",
  "Backquote",
  "Comma",
  "Period",
  "Slash",
]

const strokes: ReadonlyMap<string, { readonly code: string; readonly isShifted: boolean }> = new Map([
  [" ", { code: "Space", isShifted: false }],
  ["\n", { code: "Enter", isShifted: false }],
  ["\t", { code: "Tab", isShifted: false }],
  ...letters.flatMap((letter): Array<[string, { code: string; isShifted: boolean }]> => [
    [letter.toLowerCase(), { code: `Key${letter}`, isShifted: false }],
    [letter, { code: `Key${letter}`, isShifted: true }],
  ]),
  ...symbolCodes.flatMap((code, index): Array<[string, { code: string; isShifted: boolean }]> => [
    [plain.charAt(index), { code, isShifted: false }],
    [shifted.charAt(index), { code, isShifted: true }],
  ]),
])

export const isTyped = (key: string) => /^.$/su.test(key)

export const hasStrokes = (text: string) => /^[\t\n -~]*$/u.test(text)

export const strokeOf = (character: string) => strokes.get(character)

const emulatorKeycodes: ReadonlyMap<string, number> = new Map([
  ["ArrowUp", 19],
  ["ArrowDown", 20],
  ["ArrowLeft", 21],
  ["ArrowRight", 22],
  ["Tab", 61],
  ["Enter", 66],
  ["Backspace", 67],
  ["PageUp", 92],
  ["PageDown", 93],
  ["Delete", 112],
  ["Home", 122],
  ["End", 123],
])

export const emulatorKeycode = (key: string) => emulatorKeycodes.get(key)

export const emulatorReloadKeycode = 46
