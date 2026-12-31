export * as DeviceKeys from "./device-keys.js"

export const isTyped = (key: string) => /^.$/su.test(key)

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
