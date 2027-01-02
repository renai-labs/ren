export * as HiddenVariables from "./hidden-variables.js"

// oxlint-disable-next-line ren/no-comments -- The names of the variables Ren gave the machine for its own processes, comma-separated. The executor removes them from the commands it runs, so the agent's programs never get Ren's telemetry, keys or settings.
export const key = "EXECUTOR_HIDDEN_VARIABLES"

// oxlint-disable-next-line ren/no-comments -- Ren gives these to the agent's commands on purpose: where Ren is, and that its traffic goes through the egress.
const forCommands: ReadonlySet<string> = new Set(["REN_URL", "REN_EGRESS"])

export const namesIn = (variables: Readonly<Record<string, string | undefined>>): ReadonlyArray<string> =>
  (variables[key] ?? "").split(",").filter((name) => name.length > 0)

export const hide = (names: ReadonlyArray<string>): Readonly<Record<string, string>> => ({
  [key]: [...new Set(names)].filter((name) => !forCommands.has(name)).join(","),
})
