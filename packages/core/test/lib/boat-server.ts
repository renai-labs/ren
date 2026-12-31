export * as BoatServer from "./boat-server.js"

import { Option, Schema } from "effect"

const Body = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.optionalKey(Schema.Literals(["small", "default", "large", "xlarge"])),
    labels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    files: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String, content: Schema.String }))),
    from: Schema.optionalKey(Schema.String),
    noEnv: Schema.optionalKey(Schema.Boolean),
    setupScript: Schema.optionalKey(Schema.String),
    ttlSeconds: Schema.optionalKey(Schema.Number),
    extendOnly: Schema.optionalKey(Schema.Boolean),
    hostedPorts: Schema.optionalKey(
      Schema.Array(Schema.Struct({ port: Schema.Number, public: Schema.optionalKey(Schema.Boolean) })),
    ),
    port: Schema.optionalKey(Schema.Number),
    public: Schema.optionalKey(Schema.Boolean),
    name: Schema.optionalKey(Schema.String),
    sandboxId: Schema.optionalKey(Schema.String),
  }),
)
type Body = typeof Body.Type

export interface Run {
  readonly start: number
  end: number | null
}

export interface Sandbox {
  readonly id: string
  readonly type: "small" | "default" | "large" | "xlarge"
  state: string
  labels: Record<string, string>
  readonly runs: Array<Run>
  readonly files: Map<string, string>
  readonly from?: string | undefined
  readonly setupScript?: string | undefined
  ttlSeconds?: number
  error?: string
  dataExpiredAt?: string
  snapshotAvailable?: boolean
  setupStatus?: string
  setupError?: string
  isDeleted?: boolean
  hidesRuns?: boolean
  unbilled?: Run
  unreadable?: boolean
  minimumSeconds?: number
}

export interface Seen {
  readonly method: string
  readonly path: string
  readonly query: URLSearchParams
  readonly body: Body
  readonly idempotencyKey: string | null
  readonly confirm: string | null
}

const weights = { small: 0.5, default: 1, large: 2, xlarge: 50 / 9 }

const secondsPerDollar = 100_000

const refuse = (status: number, code: string, message: string, more: object = {}) =>
  Response.json({ ok: false, type: "sandbox.error", status, code, message, requestId: "req_1", ...more }, { status })

const overlap = (run: Run, since: number, until: number) =>
  Math.max(0, Math.min(run.end ?? until, until) - Math.max(run.start, since))

const billedSeconds = (sandbox: Sandbox, since: number, until: number) => {
  const least = (sandbox.minimumSeconds ?? 0) * 1000
  const ran = sandbox.runs.reduce((total, run) => {
    const length = overlap(run, since, until)
    return total + (length > 0 ? Math.max(least, length) : 0)
  }, 0)
  const unbilled = sandbox.unbilled ? overlap(sandbox.unbilled, since, until) : 0
  return Math.round(((ran - unbilled) / 1000) * weights[sandbox.type])
}

const shown = (sandbox: Sandbox) => ({
  id: sandbox.id,
  name: sandbox.id,
  state: sandbox.state,
  error: sandbox.error ?? null,
  labels: sandbox.labels,
  subdomain: `calm-${sandbox.id.slice(3)}`,
  desktopAvailable: false,
  snapshotAvailable: sandbox.snapshotAvailable ?? false,
  dataExpiredAt: sandbox.dataExpiredAt ?? null,
  setupStatus: sandbox.setupStatus ?? null,
  setupError: sandbox.setupError ?? null,
})

export const make = (options: { readonly key: string }) => {
  const sandboxes = new Map<string, Sandbox>()
  const snapshots = new Map<string, { status: string; sourceSandboxId: string; error?: string }>()
  const keys = new Map<string, string>()
  const seen: Array<Seen> = []
  const faults: Array<{ readonly on: string; readonly answer: () => Response; readonly isAfter?: boolean }> = []

  const add = (sandbox: Partial<Sandbox> = {}): Sandbox => {
    const id = sandbox.id ?? `bx_${String(sandboxes.size + 2).padStart(8, "2")}`
    const made = {
      type: "default" as const,
      state: "running",
      labels: {},
      runs: [],
      files: new Map<string, string>(),
      ...sandbox,
      id,
    }
    sandboxes.set(id, made)
    return made
  }

  const urlOf = (sandbox: Sandbox, port: number) => `https://calm-${sandbox.id.slice(3)}-${port}.on.boat.dev`

  const create = ({ body, idempotencyKey: key }: Seen) => {
    const known = key ? sandboxes.get(keys.get(key) ?? "") : undefined
    const sandbox =
      known ??
      add({
        type: body.type ?? "default",
        state: "provisioning",
        labels: { ...body.labels },
        runs: [{ start: Date.now(), end: null }],
        files: new Map(body.files?.map((file) => [file.path, file.content])),
        from: body.from,
        setupScript: body.setupScript,
        ttlSeconds: body.ttlSeconds ?? 3600,
        ...(body.setupScript && { setupStatus: "pending" }),
      })
    if (key) keys.set(key, sandbox.id)
    return Response.json(
      {
        ok: true,
        type: "sandbox.created",
        status: "provisioning",
        ttlSeconds: body.ttlSeconds,
        sandbox: shown(sandbox),
        hostedPorts: (body.hostedPorts ?? []).map(({ port }) => ({
          port,
          url: urlOf(sandbox, port),
        })),
      },
      { status: 202 },
    )
  }

  const usageOf = (sandbox: Sandbox, { query }: Seen) => {
    if (sandbox.unreadable) return refuse(500, "internal_error", "The meter did not answer.")
    const [since, until] = [Date.parse(query.get("since") ?? ""), Date.parse(query.get("until") ?? "")]
    const seconds = billedSeconds(sandbox, since, until)
    return Response.json({
      ok: true,
      type: "sandbox.usage",
      sandboxId: sandbox.id,
      sandboxType: sandbox.type,
      billingMultiplier: weights[sandbox.type],
      seconds,
      dollars: seconds / secondsPerDollar,
      secondsPerDollar,
      running: false,
      ...(query.get("include") === "labels" && { labels: sandbox.labels }),
    })
  }

  const periodsOf = (sandbox: Sandbox, { query }: Seen) => {
    const [since, until] = [Date.parse(query.get("since") ?? ""), Date.parse(query.get("until") ?? "")]
    const limit = Number(query.get("limit"))
    const runs = sandbox.hidesRuns
      ? []
      : sandbox.runs
          .filter((run) => (run.end ?? Infinity) > since && run.start < until)
          .toSorted((first, second) => second.start - first.start)
    return Response.json({
      ok: true,
      type: "sandbox.periods",
      periods: runs.slice(0, limit).map((run) => ({
        start: new Date(run.start).toISOString(),
        end: run.end === null ? null : new Date(run.end).toISOString(),
        first: false,
        stop: null,
      })),
      hasMore: runs.length > limit,
    })
  }

  const usageByLabel = ({ query }: Seen) => {
    const [since, until] = [Date.parse(query.get("since") ?? ""), Date.parse(query.get("until") ?? "")]
    const label = (query.get("groupBy") ?? "").replace("label:", "")
    const groups = Map.groupBy(
      [...sandboxes.values()].filter((sandbox) => sandbox.runs.some((run) => overlap(run, since, until) > 0)),
      (sandbox) => sandbox.labels[label] ?? null,
    )
    return Response.json({
      ok: true,
      type: "usage.by_label",
      groups: [...groups].map(([value, found]) => {
        const seconds = found.reduce((total, sandbox) => total + billedSeconds(sandbox, since, until), 0)
        return { value, sandboxes: found.length, seconds, dollars: seconds / secondsPerDollar }
      }),
      hasMore: false,
    })
  }

  const infoOf = (sandbox: Sandbox) => Response.json({ ok: true, type: "sandbox.info", sandbox: shown(sandbox) })

  const update = (sandbox: Sandbox, { body }: Seen) => {
    if (body.labels) sandbox.labels = { ...body.labels }
    if (body.ttlSeconds) sandbox.ttlSeconds = Math.max(sandbox.ttlSeconds ?? 0, body.ttlSeconds)
    return infoOf(sandbox)
  }

  const remove = (sandbox: Sandbox, { confirm }: Seen) => {
    if (confirm !== sandbox.id) return refuse(409, "confirmation_required", "Confirm the delete.")
    sandbox.isDeleted = true
    for (const run of sandbox.runs) run.end ??= Date.now()
    return Response.json({ ok: true, type: "deletion" }, { status: 202 })
  }

  const resume = (sandbox: Sandbox) => {
    if (sandbox.dataExpiredAt) return refuse(409, "snapshot_data_expired", "The data is deleted.")
    if (sandbox.state === "archiving") {
      sandbox.state = "archived"
      return refuse(409, "sandbox_stopping", "The sandbox is stopping.")
    }
    sandbox.state = "provisioning"
    sandbox.runs.push({ start: Date.now(), end: null })
    return Response.json({ ok: true, type: "sandbox.resuming", id: sandbox.id }, { status: 202 })
  }

  const readFile = (sandbox: Sandbox, { query }: Seen) => {
    const content = sandbox.files.get(query.get("path") ?? "")
    return content === undefined
      ? refuse(404, "file_not_found", "No such file.")
      : Response.json({ ok: true, type: "file.read", content })
  }

  const list = ({ query }: Seen) => {
    const [name = "", ...value] = (query.get("label") ?? "").split("=")
    const found = [...sandboxes.values()].filter(
      (sandbox) => !sandbox.isDeleted && sandbox.labels[name] === value.join("="),
    )
    const at = Number(query.get("cursor") ?? 0)
    return Response.json({
      ok: true,
      type: "sandbox.list",
      sandboxes: found.slice(at, at + 2).map(shown),
      pageInfo: { nextCursor: String(at + 2), hasMore: found.length > at + 2, limit: 2 },
    })
  }

  const save = ({ body }: Seen) => {
    snapshots.set(body.name ?? "", { status: "saving", sourceSandboxId: body.sandboxId ?? "" })
    return Response.json({ ok: true, type: "snapshot.saved.saving" }, { status: 202 })
  }

  const snapshotOf = (name: string) => {
    const snapshot = snapshots.get(name)
    return snapshot
      ? Response.json({ ok: true, type: "snapshot.saved.info", snapshot: { name, ...snapshot } })
      : refuse(404, "snapshot_not_found", "No such snapshot.")
  }

  const routes: Readonly<Record<string, (request: Seen) => Response>> = {
    "GET usage": usageByLabel,
    "GET sandboxes": list,
    "POST sandboxes": create,
    "POST saved-snapshots": save,
  }

  const meterRoutes: Readonly<Record<string, (sandbox: Sandbox, request: Seen) => Response>> = {
    "GET usage": usageOf,
    "GET periods": periodsOf,
  }

  const sandboxRoutes: Readonly<Record<string, (sandbox: Sandbox, request: Seen) => Response>> = {
    "GET ": infoOf,
    "PATCH ": update,
    "DELETE ": remove,
    "POST resume": resume,
    "POST host": (sandbox, { body }) =>
      Response.json({ ok: true, type: "port.hosted", port: body.port, url: urlOf(sandbox, body.port ?? 0) }),
    "GET files": readFile,
  }

  const unknown = () => refuse(404, "not_found", "Not found.")

  const answerFor = (sandbox: Sandbox, route: string, request: Seen) => {
    const answered = meterRoutes[route] ?? (sandbox.isDeleted ? undefined : sandboxRoutes[route])
    return answered ? answered(sandbox, request) : unknown()
  }

  const answer = (request: Seen) => {
    const [collection = "", id = "", action = ""] = request.path.split("/").slice(3)
    if (collection === "saved-snapshots" && id) return snapshotOf(id)
    if (!id) return routes[`${request.method} ${collection}`]?.(request) ?? unknown()
    const sandbox = sandboxes.get(id)
    return sandbox ? answerFor(sandbox, `${request.method} ${action}`, request) : unknown()
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url)
      const text = await request.text()
      const asked = {
        method: request.method,
        path: url.pathname,
        query: url.searchParams,
        body: Option.getOrElse(Schema.decodeUnknownOption(Body)(text), () => ({})),
        idempotencyKey: request.headers.get("idempotency-key"),
        confirm: request.headers.get("x-ascii-confirm-delete"),
      }
      seen.push(asked)
      if (request.headers.get("authorization") !== `Bearer ${options.key}`)
        return refuse(401, "unauthorized", "Unauthorized")
      const at = faults.findIndex((fault) => `${asked.method} ${asked.path}`.match(fault.on))
      const fault = at === -1 ? undefined : faults.splice(at, 1).at(0)
      if (fault?.isAfter) answer(asked)
      return fault ? fault.answer() : answer(asked)
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}/api/v1`,
    sandboxes,
    snapshots,
    seen,
    faults,
    refuse,
    add,
    stop: () => server.stop(true),
    reset: () => {
      sandboxes.clear()
      snapshots.clear()
      keys.clear()
      seen.length = 0
      faults.length = 0
    },
  }
}
