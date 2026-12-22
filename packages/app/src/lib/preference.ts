export * as Preference from "./preference.js"

import type { ChatSettings } from "@ren/chat"
import { Option, Schema } from "effect"
import { useSyncExternalStore } from "react"
import { Platform } from "../platform/platform.js"

type Key = ChatSettings.Setting<unknown>["key"]

export function make<A>(key: Key, schema: Schema.Codec<A>, fallback: A) {
  const codec = Schema.fromJsonString(schema)
  const decode = Schema.decodeUnknownOption(codec)
  const valueOf = (raw: string | undefined) => Option.getOrElse(decode(raw), () => fallback)
  const encode = Schema.encodeSync(codec)
  const initial = encode(fallback)
  let last: { readonly raw: string | undefined; readonly value: A; readonly isDefault: boolean } | undefined
  const cached = (raw: string | undefined) => {
    if (last === undefined || last.raw !== raw) {
      const value = valueOf(raw)
      last = { raw, value, isDefault: encode(value) === initial }
    }
    return last
  }
  return {
    key,
    fallback,
    isDefault: (storage: Platform.Storage) => cached(storage.get(key)).isDefault,
    decode: (raw: string | undefined) => cached(raw).value,
    read: (storage: Platform.Storage) => valueOf(storage.get(key)),
    write: (storage: Platform.Storage, value: A) => storage.set(key, encode(value)),
  }
}

export function choice<A extends string | number>(key: Key, values: readonly A[], fallback: NoInfer<A>) {
  return { ...make(key, Schema.Literals(values), fallback), values }
}

export const from = <A>(setting: ChatSettings.Setting<A>) => make(setting.key, setting.schema, setting.fallback)

export type Info<A> = ReturnType<typeof make<A>>

export function usePreference<A>(preference: Info<A>) {
  const storage = Platform.usePlatform().storage
  const raw = useSyncExternalStore(
    (listener) => storage.subscribe((key) => (key === null || key === preference.key) && listener()),
    () => storage.get(preference.key),
  )
  return preference.decode(raw)
}

export function useSetPreference() {
  const storage = Platform.usePlatform().storage
  return <A>(preference: Info<A>, value: A) => preference.write(storage, value)
}

export function useSetting<A>(preference: Info<A>) {
  const set = useSetPreference()
  return [usePreference(preference), (value: A) => set(preference, value)] as const
}

type Resettable = { readonly key: string; readonly isDefault: (storage: Platform.Storage) => boolean }

export function useReset(preferences: ReadonlyArray<Resettable>) {
  const storage = Platform.usePlatform().storage
  const allDefault = useSyncExternalStore(storage.subscribe, () =>
    preferences.every((preference) => preference.isDefault(storage)),
  )
  const reset = () => {
    const previous = preferences.map(({ key }) => ({ key, raw: storage.get(key) }))
    for (const item of previous) storage.remove(item.key)
    return () => {
      for (const item of previous) {
        if (item.raw === undefined) storage.remove(item.key)
        else storage.set(item.key, item.raw)
      }
    }
  }
  return { allDefault, reset }
}
