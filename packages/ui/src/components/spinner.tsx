import { part } from "../lib/part.js"
import { IconLoader } from "@tabler/icons-react"

const Spinner = part(IconLoader, "spinner", "size-4 animate-spin", { role: "status", "aria-label": "Loading" })

export { Spinner }
