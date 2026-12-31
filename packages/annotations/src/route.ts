export * as Route from "./route.js"

export const maximumLength = 500

export const from = (url: { readonly pathname: string; readonly search: string }) => {
  // oxlint-disable-next-line ren/no-comments -- A key without a value can be a secret itself, as in /invite?<token>.
  const named = [...new URLSearchParams(url.search)].flatMap(([key, value]) => (key && value ? [key] : []))
  const keys = [...new Set(named)].toSorted()
  const query = keys.map((key) => encodeURIComponent(key)).join("&")
  return `${url.pathname}${query && `?${query}`}`.slice(0, maximumLength)
}

const pathnameOf = (route: string) => route.split("?").at(0)

export const isSamePage = (left: string, right: string) => pathnameOf(left) === pathnameOf(right)
