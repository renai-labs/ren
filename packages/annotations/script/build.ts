import { fileURLToPath } from "node:url"
import { PageScript } from "./lib/page-script.js"

await Bun.write(fileURLToPath(new URL("../src/generated/page-script.ts", import.meta.url)), await PageScript.build())
