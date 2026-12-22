import { useEffect, useEffectEvent, useRef } from "react"
import { AsyncResult } from "effect/reactivity"

export function useRefreshOn(version: number, refresh: () => void, options?: { initial: boolean }) {
  const seen = useRef(options?.initial ? undefined : version)
  const run = useEffectEvent(refresh)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    run()
  }, [version])
}

type Read = { result: AsyncResult.AsyncResult<unknown, unknown>; refresh: () => void }

export function useRevalidate(version: number, read: Read) {
  useRefreshOn(version, read.refresh, { initial: AsyncResult.isSuccess(read.result) })
}
