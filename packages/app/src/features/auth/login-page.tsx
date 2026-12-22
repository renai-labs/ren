import { getRouteApi } from "@tanstack/react-router"
import { Account } from "./form.js"
import { useCompleteAuth } from "./use-complete-auth.js"

const route = getRouteApi("/login")

export function LoginPage() {
  const flow = useCompleteAuth(route.useSearch())
  return <Account {...flow} />
}
