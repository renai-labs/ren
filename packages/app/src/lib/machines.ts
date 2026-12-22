export * as Machines from "./machines.js"

import { Pages } from "./pages.js"
import type { Runtime } from "./runtime.js"

export const options = (client: Runtime.Context["client"]) =>
  Pages.all(["environment-template", "all"], client["environment-template"].list, {})
