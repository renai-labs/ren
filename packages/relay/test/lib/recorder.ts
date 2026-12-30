export * as Recorder from "./recorder.js"

import { Effect, Exit, Formatter, Layer, Logger, References, Tracer } from "effect"

export class Lines {
  readonly all: Array<string> = []
  private readonly waiting = new Set<() => void>()

  push(line: string) {
    this.all.push(line)
    for (const check of this.waiting) check()
  }

  count(...words: ReadonlyArray<string>) {
    return this.all.filter((line) => words.every((word) => line.includes(word))).length
  }

  waitFor(options: { readonly after?: number }, ...words: ReadonlyArray<string>) {
    return Effect.callback<void>((resume) => {
      const check = () => {
        if (this.count(...words) > (options.after ?? 0)) resume(Effect.void)
      }
      this.waiting.add(check)
      check()
      return Effect.sync(() => this.waiting.delete(check))
    })
  }
}

export interface Recorder {
  readonly lines: Lines
  readonly layer: Layer.Layer<never>
}

export const make = (): Recorder => {
  const lines = new Lines()
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      const end = span.end.bind(span)
      return Object.assign(span, {
        end: (...args: Parameters<typeof end>) => {
          end(...args)
          lines.push(
            Formatter.format({
              span: span.name,
              attributes: [...span.attributes],
              events: span.events,
              failure: Exit.getCause(args[1]),
            }),
          )
        },
      })
    },
  })
  return {
    lines,
    layer: Layer.mergeAll(
      Logger.layer([
        Logger.make((options) => {
          lines.push(
            Formatter.format({
              message: options.message,
              cause: options.cause,
              annotations: options.fiber.getRef(References.CurrentLogAnnotations),
            }),
          )
        }),
      ]),
      Layer.succeed(References.MinimumLogLevel)("Debug"),
      Layer.succeed(Tracer.Tracer, tracer),
    ),
  }
}

export const silent = Layer.succeed(References.MinimumLogLevel)("None")
