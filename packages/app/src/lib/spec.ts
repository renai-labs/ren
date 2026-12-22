export * as Spec from "./spec.js"

import { Result, Schema, SchemaIssue } from "effect"
import { parseDocument } from "yaml"

export type Problem = { readonly path: string; readonly message: string }
export type Checked<A> =
  | { readonly _tag: "valid"; readonly declaration: A }
  | { readonly _tag: "invalid"; readonly problems: ReadonlyArray<Problem> }

export const label = (problem: Problem) => (problem.path ? `${problem.path}: ${problem.message}` : problem.message)

const formatter = SchemaIssue.makeFormatterStandardSchemaV1()

export function decoder<A>(schema: Schema.Decoder<A>) {
  const decode = Schema.decodeUnknownResult(schema, { errors: "all" })
  return (input: unknown): Checked<A> => {
    const result = decode(input)
    if (Result.isSuccess(result)) return { _tag: "valid", declaration: result.success }
    const problems = formatter(result.failure.issue).issues.map(({ path, message }) => ({
      path: path?.map((key) => String(typeof key === "object" ? key.key : key)).join(".") ?? "",
      message,
    }))
    return { _tag: "invalid", problems }
  }
}

export function parse(text: string) {
  const document = parseDocument(text)
  if (document.errors.length)
    return Result.fail(document.errors.map((error) => error.message.split("\n").at(0) ?? error.message))
  return Result.try({
    try: (): unknown => document.toJS(),
    catch: (error) => [error instanceof Error ? error.message : "Invalid YAML."],
  })
}

export function read<A>(text: string, check: (input: unknown) => Checked<A>): Checked<A> {
  const parsed = parse(text)
  if (Result.isSuccess(parsed)) return check(parsed.success ?? {})
  return {
    _tag: "invalid",
    problems: parsed.failure.map((message) => ({ path: "", message: message.replace(/:$/u, ".") })),
  }
}
