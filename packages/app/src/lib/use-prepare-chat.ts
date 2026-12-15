import { useMutation } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import { RouterContext } from "./router-context.js"

export function usePrepareChat(spaceId: string | undefined) {
  const { api } = RouterContext.useRouterContext()
  const prepare = useMutation(api.chat.prepare.mutationOptions())
  const mutate = prepare.mutate
  const prepared = useRef(new Set<string>())
  useEffect(() => {
    if (!spaceId || prepared.current.has(spaceId)) return
    prepared.current.add(spaceId)
    mutate({ id: spaceId })
  }, [spaceId, mutate])
}
