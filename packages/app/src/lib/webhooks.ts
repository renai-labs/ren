export * as Webhooks from "./webhooks.js"

import { parse, unparse } from "@bufbuild/cel"
import type {
  WebhookInfo,
  WebhookModeReason,
  WebhookParser,
  WebhookRequestOutcome,
  WebhookSignature,
} from "@ren/client"
import { Webhook } from "@ren/schema/webhook"
import { Option, Record, String, Struct } from "effect"

export type Tone = "done" | "failed" | "waiting" | "quiet"

const tones = {
  queued: "waiting",
  started: "done",
  continued: "done",
  failed: "failed",
  recorded: "quiet",
  throttled: "quiet",
  answered: "done",
  rejected: "failed",
  ignored: "quiet",
  duplicate: "quiet",
} as const satisfies Record<WebhookRequestOutcome, Tone>

export const outcomes = Record.map(tones, (tone, key) => ({ tone, label: String.capitalize(key) }))

export const replayable: ReadonlyArray<WebhookRequestOutcome> = ["queued", "recorded", "throttled", "failed"]

const modeReasons: Readonly<Record<WebhookModeReason, string>> = {
  owner_left: "Debug: the owner and the fallback user left the space. Make it live to run it as you.",
  agent_removed: "Debug: its agent left the space. Pick another agent.",
  parser_broken: "Debug: the parser broke on 5 requests in a row.",
  preset_removed: "Debug: the app no longer has this preset.",
}

export const modeReason = (webhook: WebhookInfo) => webhook.modeReason && modeReasons[webhook.modeReason]

export const signatureLabels: Record<WebhookSignature["kind"], string> = {
  none: "URL only",
  header: "Header equals the secret",
  hmac: "HMAC of the body",
  standard: "Standard Webhooks",
  stripe: "Stripe",
}
export const signatureKinds = Record.collect(signatureLabels, (value, label) => ({ value, label }))

export const signatureOf = (webhook: Pick<WebhookInfo, "parser">): WebhookSignature =>
  webhook.parser?.signature ?? { kind: "none" }

export const needsSecret = (parser: WebhookParser | null) => (parser?.signature?.kind ?? "none") !== "none"

export const authHeader = "x-ren-secret"

export const canGoLive = (webhook: Pick<WebhookInfo, "parser" | "hasSigningSecret">) =>
  webhook.parser !== null && (signatureOf(webhook).kind === "none" || webhook.hasSigningSecret)

export function modeChange(webhook: WebhookInfo, { active }: { active: boolean }) {
  const mode = active ? "live" : "listening"
  if (webhook.mode === mode || (active && !canGoLive(webhook))) return
  return { id: webhook.id, mode } as const
}

export const defaultAgent = "default"

const comparisons = { is: "_==_", "is not": "_!=_", "is one of": "@in", exists: undefined }
export const operators = Record.collect(comparisons, (value, fn) => ({ value, label: value, fn }))
type Operator = keyof typeof comparisons

export type Condition = Readonly<ReturnType<typeof condition>>

export const celOf = (conditions: ReadonlyArray<Condition>) =>
  conditions
    .map(({ path: raw, operator, value }) => {
      const path = raw.trim()
      if (!path) return ""
      if (operator === "exists") return `has(${path})`
      if (operator === "is one of") {
        const items = value.split(",").map(String.trim).filter(Boolean)
        return `${path} in [${items.map((item) => JSON.stringify(item)).join(", ")}]`
      }
      return `${path} ${operator === "is" ? "==" : "!="} ${JSON.stringify(value)}`
    })
    .filter(Boolean)
    .join(" && ")

type Expr = ReturnType<typeof parse>["expr"]

const textOf = ({ exprKind }: Expr) => {
  const constant = exprKind.case === "constExpr" && exprKind.value.constantKind
  return constant && constant.case === "stringValue" ? constant.value : undefined
}

const condition = (path: string, operator: Operator, value: string) => ({
  id: crypto.randomUUID(),
  path,
  operator,
  value,
})

const complete = <A>(items: Array<A | undefined>) => (items.every((item) => item !== undefined) ? items : undefined)

const listOfTexts = ({ exprKind }: Expr) =>
  exprKind.case === "listExpr" ? complete(exprKind.value.elements.map(textOf))?.join(", ") : undefined

const conditionOf = (expr: Expr): Condition | undefined => {
  const kind = expr.exprKind
  if (kind.case === "selectExpr" && kind.value.testOnly && kind.value.operand)
    return condition(`${unparse(kind.value.operand)}.${kind.value.field}`, "exists", "")
  if (kind.case !== "callExpr" || kind.value.args.length !== 2) return undefined
  const operator = operators.find((item) => item.fn === kind.value.function)?.value
  const [path, value] = kind.value.args
  if (!operator || !path || !value) return undefined
  const text = operator === "is one of" ? listOfTexts(value) : textOf(value)
  return text === undefined ? undefined : condition(unparse(path), operator, text)
}

const conjunctsOf = (expr: Expr): ReadonlyArray<Expr> => {
  const kind = expr.exprKind
  return kind.case === "callExpr" && kind.value.function === "_&&_" ? kind.value.args.flatMap(conjunctsOf) : [expr]
}

const parseFilter = Option.liftThrowable(parse)

export const conditionsOf = (cel: string | undefined): ReadonlyArray<Condition> | undefined => {
  if (!cel?.trim()) return []
  const parsed = parseFilter(cel)
  return Option.isSome(parsed) ? complete(conjunctsOf(parsed.value.expr).map(conditionOf)) : undefined
}

const expressions = Struct.omit(Webhook.Parser.fields, ["signature"])

export const parserDraft = (webhook: WebhookInfo) => ({
  signature: signatureOf(webhook),
  ...Record.map(expressions, (_, key) => webhook.parser?.[key] ?? ""),
  filter: conditionsOf(webhook.parser?.filter) ?? webhook.parser?.filter ?? "",
})
export type ParserDraft = Readonly<ReturnType<typeof parserDraft>>

export const parserOf = (draft: ParserDraft): WebhookParser => {
  const values = Record.map(expressions, (_, key) => {
    const value = draft[key]
    return (typeof value === "string" ? value : celOf(value)).trim()
  })
  return { signature: draft.signature, ...Record.filter(values, Boolean) }
}

export const withCondition = (parser: ParserDraft, path = "", value = "") => {
  const added = condition(path, "is", value)
  const filter = parser.filter
  if (typeof filter !== "string") return { filter: [...filter, added] }
  return { filter: [filter.trim(), celOf([added])].filter(Boolean).join(" && ") }
}

export const paths = {
  threadKey: [
    "Session continuation key",
    "body.person.properties.email",
    "Requests with the same value go into one session.",
  ],
  eventId: ["Event identifier", "body.event.uuid", "Ren skips a request whose identifier it has already seen."],
  title: ["Session title", "body.person.properties.email"],
  handshake: [
    "Verification reply",
    "has(query.validationToken) ? … : null",
    "The answer for apps that check the URL before they send events.",
  ],
} as const

export const childPath = (path: string, key: string) => {
  if (/^\d+$/u.test(key)) return `${path}[${key}]`
  return /^[A-Za-z_]\w*$/u.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`
}

export const sizeOf = (bytes: number | null) => {
  if (bytes === null) return "no body"
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`
}
