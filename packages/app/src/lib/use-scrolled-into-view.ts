import { useEffect, useRef } from "react"

export function useScrolledIntoView<A extends HTMLElement>(key: string | undefined) {
  const target = useRef<A>(null)
  useEffect(() => {
    if (key !== undefined) target.current?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [key])
  return target
}
