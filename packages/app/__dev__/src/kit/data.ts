import { use } from "react"
import { recorded } from "./mock/fetch.js"

const cache = new Map<string, Promise<unknown>>()

/**
 * Recorded API data inside a story's render, for components that take data as props:
 * `const tasks = useRecorded<{ items: Task[] }>("GET /tasks").items`.
 * The key is "METHOD /path" with or without a query; the closest recording answers. Suspends once, then is stable.
 */
export function useRecorded<Body = unknown>(key: string): Body {
  const existing = cache.get(key)
  if (existing) return use(existing) as Body
  const loading = recorded<Body>(key)
  cache.set(key, loading)
  return use(loading)
}
