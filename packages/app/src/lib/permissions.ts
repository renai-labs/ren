export * as Permissions from "./permissions.js"

import { Permission } from "@ren/schema/permission"
import { Schema } from "effect"

export const effects = Permission.RuleEffect.literals
export const decisions = ["allow", ...effects] as const
type Decision = (typeof decisions)[number]

type Rule = Permission.Rule

const pattern = (label: string, placeholder: string, noun: string, help: string) => ({
  label,
  placeholder,
  noun,
  help: `${help} * matches any text, and * alone matches every ${noun}.`,
})

const file = (example: string) =>
  pattern("File path", example, "file", "A path inside the chat folder, or an absolute path outside it.")

const search = (example: string) => pattern("Search pattern", example, "pattern", "The pattern the agent searches for.")

const command = pattern(
  "Command",
  "git push *",
  "command",
  "Checked against each command. “git push *” also matches “git push”.",
)
const url = pattern("URL", "https://internal.example.com/*", "URL", "The full URL.")
const query = pattern("Search query", "*salaries*", "search", "The search query.")
const agent = pattern("Agent name", "general", "agent", "The name of the subagent.")
const skill = pattern("Skill", "deploy-*", "skill", "The skill’s ID.")
const folder = pattern("Folder", "/etc/*", "folder", "An absolute path ending in /*.")

const action = (value: string, label: string, description: string, resource?: ReturnType<typeof pattern>) => ({
  value,
  label,
  description,
  pattern: resource,
})

export const common = [
  action("read", "Read files", "Open and inspect files.", file("secrets/*")),
  action("edit", "Edit files", "Create, change and patch files.", file("*.env")),
  action("shell", "Run commands", "Run commands in the terminal.", command),
  action("webfetch", "Fetch web pages", "Read content from URLs.", url),
  action("websearch", "Search the web", "Run internet searches.", query),
  action("subagent", "Use subagents", "Hand work to other agents.", agent),
  action("skill", "Load skills", "Load specialized instructions.", skill),
  action(
    "external_directory",
    "Use folders outside the chat",
    "Read and change files outside the chat’s folder.",
    folder,
  ),
  action("question", "Ask questions", "Stop and ask someone in the chat."),
  action("execute", "Run code", "Run code that calls apps and tools (Code Mode)."),
]

const actions = [
  ...common,
  action("glob", "Find files", "List files by name.", search("**/*.pem")),
  action("grep", "Search in files", "Search file contents.", search("password")),
  action("write", "Write files", "Write whole files."),
  action("patch", "Patch files", "Apply patches to files."),
]

export const byAction = new Map(actions.map((each) => [each.value, each]))

const other = "other"
export const choices = [...actions, { value: other, label: "Other tool…" }]

export function draftOf(rule: Rule = { action: "shell", resource: "", effect: "ask" }) {
  const choice = byAction.get(rule.action)?.value
  return { choice: choice ?? other, tool: choice ? "" : rule.action, pattern: rule.resource, effect: rule.effect }
}

const anyPattern = pattern("Pattern", "*", "use", "What the tool works on.")

export function editor(draft: ReturnType<typeof draftOf>) {
  const known = byAction.get(draft.choice)
  const pattern = known ? known.pattern : anyPattern
  const rule: Rule = {
    action: known?.value ?? draft.tool.trim(),
    resource: pattern ? draft.pattern.trim() : "*",
    effect: pattern ? draft.effect : "deny",
  }
  const validate = (rules: Permission.RuleList, index: number, scope: string) => {
    if (!rule.action) return { field: "tool", message: "Enter the tool’s name." }
    if (pattern && !rule.resource)
      return { field: "pattern", message: `Enter a pattern, or * for every ${pattern.noun}.` }
    if (!rules.some((each, i) => i !== index && each.action === rule.action && each.resource === rule.resource)) return
    return {
      field: pattern ? "pattern" : "action",
      message: `${scope} already has a rule for ${rule.resource === "*" ? "this action" : rule.resource}.`,
    }
  }
  return { known, pattern, rule, validate }
}

export const isStricter = (left: Decision, right: Decision) => decisions.indexOf(left) > decisions.indexOf(right)

export const strictest = <R extends Rule>(rules: readonly R[]) =>
  rules.find((rule) => rule.effect === "deny") ?? rules.at(0)

const special = /[.+^${}()|[\]\\]/g

const matches = (input: string, pattern: string) => {
  const escaped = pattern.replaceAll(special, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")
  return new RegExp(`^${escaped.endsWith(" .*") ? `${escaped.slice(0, -3)}( .*)?` : escaped}$`, "s").test(input)
}

export const defaults = <R extends Rule>(rules: readonly R[], action: string) =>
  rules.filter((rule) => rule.resource === "*" && matches(action, rule.action))

export const withDefault = (rules: Permission.RuleList, action: string, effect: Decision): Permission.RuleList => {
  const current = (rule: Rule) => rule.action === action && rule.resource === "*"
  const index = rules.findIndex(current)
  const rest = rules.filter((rule) => !current(rule))
  if (effect === "allow") return rest
  const rule = { action, resource: "*", effect }
  return index === -1 ? [...rest, rule] : rest.toSpliced(index, 0, rule)
}

export const covers = (outer: Rule, rule: Rule) =>
  !isStricter(rule.effect, outer.effect) && matches(rule.action, outer.action) && matches(rule.resource, outer.resource)

export const parse = Schema.decodeUnknownResult(Schema.fromJsonString(Permission.RuleList))
