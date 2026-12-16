export * as Egress from "./egress.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Credential } from "@ren/schema/credential"
import { Hand } from "@ren/schema/hand"
import { Models } from "@ren/schema/models"
import { Workload } from "@ren/schema/workload"
import { eq } from "drizzle-orm"
import { Context, DateTime, Effect, Layer, Option, Result, Schema } from "effect"
import { AppProfiles } from "./app/profiles.js"
import { CredentialCallers } from "./credential-callers.js"
import { CredentialRefresh } from "./credential-refresh.js"
import { CredentialSource } from "./credential-source.js"
import { Credentials } from "./credentials.js"
import { EgressControl } from "./egress-control.js"
import { Injection } from "./injection.js"
import { MachineNetwork } from "./machine-network.js"

// oxlint-disable-next-line ren/no-comments -- Ren's own egress authenticates with mTLS and may name a connection by the login it checked (`Login` proof). Another proxy is limited to its orgs.
export interface Principal {
  readonly kind: "ren" | "registered"
  readonly orgs: "all" | ReadonlyArray<Auth.OrganizationID>
}

export interface Request {
  readonly proof: CredentialCallers.Proof
  readonly host: string
  readonly port: number
  readonly method: string
  readonly path: string
  readonly placeholders: ReadonlyArray<string>
  readonly ops: ReadonlyArray<Injection.OpName>
}

export type Authenticated =
  | { readonly ok: true; readonly workload: string }
  | { readonly ok: false; readonly reason: "unknown_workload" | "generation_retired" | "principal_scope" }

// oxlint-disable-next-line ren/no-comments -- What an egress reports after an upstream answered 401, or 403 with `insufficient_scope`, to a request with refreshable labels.
export interface Report {
  readonly login: string
  readonly host: string
  readonly status: 401 | 403
  readonly scope?: string
  readonly labels: ReadonlyArray<{ readonly label: string; readonly revision: number }>
}

export interface Interface {
  readonly resolve: (principal: Principal, request: Request) => Effect.Effect<Injection.Reply>
  readonly unauthorized: (principal: Principal, report: Report) => Effect.Effect<void>
  readonly authenticate: (principal: Principal, proof: CredentialCallers.Proof) => Effect.Effect<Authenticated>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Egress") {}

export const ttlSeconds = 30

// oxlint-disable-next-line ren/no-comments -- A model request that names someone who cannot chat in the brain's space is refused and audited; a strip would hide a stamping bug or an injection.
const isOutsider = (label: string, value: CredentialSource.Value, field: Option.Option<string>) =>
  label === Models.personLabel && value.type === "fields" && !Option.exists(field, (name) => name in value.fields)

const deny = (reason: Injection.DenyReason, label?: string): Injection.Reply =>
  label ? { allow: false, reason, label } : { allow: false, reason }

// oxlint-disable-next-line ren/no-comments -- Who (CredentialCallers), what it reaches (AppProfiles), which (Credentials.match), value (CredentialSource), where (Injection.plan). Logs hold labels, never values.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const callers = yield* CredentialCallers.Service
    const credentials = yield* Credentials.Service
    const sources = yield* CredentialSource.Service
    const refresh = yield* CredentialRefresh.Service
    const control = yield* EgressControl.Service
    const profiles = yield* AppProfiles.Service
    const database = yield* Database.Service

    // oxlint-disable-next-line ren/no-comments -- Reach decides which profiles' credentials are candidates; Credentials never reads reach.
    const candidatesOf = Effect.fnUntraced(function* (scope: Credentials.Scope) {
      const reached = yield* profiles.reachable(scope)
      return yield* sources.candidates(
        scope,
        reached.map((profile) => profile.id),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- The host list the machine's provider last got; none for any host. A machine whose credential requests go to the forward entry reaches any target through it, so Ren keeps the list there.
    const hostListOf = Effect.fnUntraced(function* (workload: Workload.Info) {
      const rows =
        workload.kind === "brain"
          ? yield* database.db
              .select({ hosts: Database.Schema.brain.network_hosts })
              .from(Database.Schema.brain)
              .where(eq(Database.Schema.brain.id, Brain.ID.make(workload.id)))
              .pipe(Effect.orDie)
          : yield* database.db
              .select({ hosts: Database.Schema.environment.network_hosts })
              .from(Database.Schema.environment)
              .where(eq(Database.Schema.environment.id, Hand.ID.make(workload.id)))
              .pipe(Effect.orDie)
      return Option.fromNullishOr(rows.at(0)?.hosts)
    })

    const caller = Effect.fnUntraced(function* (principal: Principal, proof: CredentialCallers.Proof) {
      if (proof.kind === "Login" && principal.kind !== "ren") return Result.fail("unknown_workload" as const)
      const verified = yield* callers.verify(proof)
      if (!verified.ok) return Result.fail(verified.reason)
      if (principal.orgs !== "all" && !principal.orgs.includes(verified.caller.organizationId))
        return Result.fail("principal_scope" as const)
      return Result.succeed(verified.caller)
    })

    const wantScopes = (candidate: Credentials.Candidate, scope: string | undefined) =>
      candidate.type === "oauth" && Schema.is(Credential.ID)(candidate.id) && scope
        ? credentials.addWantedScopes(
            candidate.id,
            scope.split(" ").filter((part) => part.length > 0),
          )
        : Effect.void

    const renew = Effect.fnUntraced(function* (
      candidate: Credentials.Candidate,
      reported: { readonly label: string; readonly revision: number },
      scope: Credentials.Scope,
    ) {
      if (candidate.source === "minted") {
        yield* sources.forget(candidate, scope)
        return yield* control.invalidate({ label: reported.label })
      }
      if (!Schema.is(Credential.ID)(candidate.id)) return
      if (candidate.revision !== reported.revision) return yield* control.invalidate({ label: reported.label })
      if (!(yield* credentials.claimUnauthorized(candidate.id, reported.revision))) {
        yield* Effect.logInfo(`Credential ${reported.label} refreshed after a 401 less than 5 minutes ago`)
        return
      }
      yield* refresh.refresh(candidate.id, { revision: reported.revision })
    })

    // oxlint-disable-next-line ren/no-comments -- One matched credential: its value and the ops that put it in the request, or the deny reply.
    const planMatch = Effect.fnUntraced(function* (
      match: Credentials.Matched,
      scope: Credentials.Scope,
      workload: string,
      request: Request,
    ) {
      const label = match.candidate.label
      if (match.candidate.status === "reconnect") return Result.fail(deny("credential_reconnect", label))
      const value = yield* sources.value(match.candidate, scope).pipe(Effect.option, Effect.map(Option.flatten))
      if (Option.isNone(value)) return Result.fail(deny("credential_missing", label))
      const named = match.placeholder.field
      if (isOutsider(label, value.value.value, named)) {
        yield* Effect.logWarning("Egress refused a model request for a person outside the brain's space").pipe(
          Effect.annotateLogs({ workload, label, member: Option.getOrElse(named, () => ""), host: request.host }),
        )
        return Result.fail(deny("principal_scope", label))
      }
      const ops = Injection.plan(match.candidate, value.value.value, match.placeholder)
      if (Result.isFailure(ops)) {
        yield* Effect.logWarning(`Credential ${label} holds a value that cannot go into a header`).pipe(
          Effect.annotateLogs({ workload, host: request.host, label }),
        )
        return Result.fail(deny("credential_missing", label))
      }
      if (ops.success.some((op) => !request.ops.includes(op.op))) return Result.fail(deny("egress_outdated", label))
      return Result.succeed({
        ops: ops.success,
        expiries: value.value.expiresAt ? [Math.floor(DateTime.toEpochMillis(value.value.expiresAt) / 1000)] : [],
      })
    })

    return Service.of({
      authenticate: Effect.fn("Egress.authenticate")(function* (principal: Principal, proof: CredentialCallers.Proof) {
        const found = yield* caller(principal, proof)
        if (Result.isFailure(found)) return { ok: false, reason: found.failure }
        return { ok: true, workload: Workload.key(found.success.workload) }
      }),

      resolve: Effect.fn("Egress.resolve")(function* (principal: Principal, request: Request) {
        const found = yield* caller(principal, request.proof)
        if (Result.isFailure(found)) return deny(found.failure)
        const scope = yield* credentials.scopeOf(found.success.workload)
        if (Option.isNone(scope)) return deny("unknown_workload")
        const workload = Workload.key(found.success.workload)
        const hostList = yield* hostListOf(found.success.workload)
        if (Option.isSome(hostList) && !MachineNetwork.allows(hostList.value, request.host)) {
          yield* Effect.logInfo("Egress denied a request outside the machine's host list").pipe(
            Effect.annotateLogs({ workload, host: request.host }),
          )
          return deny("host_not_allowed")
        }
        const matched = Credentials.match(yield* candidatesOf(scope.value), request)
        if (!matched.ok) {
          yield* Effect.logInfo("Egress denied a request").pipe(
            Effect.annotateLogs({ workload, host: request.host, reason: matched.reason, label: matched.label ?? "" }),
          )
          return deny(matched.reason, matched.label)
        }
        const planned: Array<Injection.Op> = []
        const expiries: Array<number> = []
        for (const match of matched.matches) {
          const one = yield* planMatch(match, scope.value, workload, request)
          if (Result.isFailure(one)) return one.failure
          planned.push(...one.success.ops)
          expiries.push(...one.success.expiries)
        }
        yield* Effect.logInfo("Egress injected credentials").pipe(
          Effect.annotateLogs({
            workload,
            host: request.host,
            labels: matched.matches.map((match) => match.candidate.label).join(","),
          }),
        )
        return {
          allow: true,
          workload,
          ttl: ttlSeconds,
          ...(expiries.length > 0 && { expiresAt: Math.min(...expiries) }),
          labels: [...new Set(matched.matches.map((match) => match.candidate.label))],
          inject: planned,
          refreshable: [
            ...new Map(
              matched.matches.flatMap((match) =>
                typeof match.candidate.revision !== "number"
                  ? []
                  : [[match.candidate.label, { label: match.candidate.label, revision: match.candidate.revision }]],
              ),
            ).values(),
          ],
        }
      }),

      // oxlint-disable-next-line ren/no-comments -- Ren finds each label as a resolve would. A newer stored revision means the 401 belongs to a value that is gone, so only the caches clear. The same revision refreshes once per 5 minutes; a 401 never changes the status. A 403 on a sign-in records the wanted scopes.
      unauthorized: Effect.fn("Egress.unauthorized")(function* (principal: Principal, report: Report) {
        const found = yield* caller(principal, { kind: "Login", username: report.login })
        if (Result.isFailure(found)) {
          yield* Effect.logInfo("Egress reported a 401 for an unknown login").pipe(
            Effect.annotateLogs({ reason: found.failure }),
          )
          return
        }
        const scope = yield* credentials.scopeOf(found.success.workload)
        if (Option.isNone(scope)) return
        const candidates = yield* candidatesOf(scope.value)
        yield* Effect.forEach(
          report.labels,
          (reported) => {
            const matched = Credentials.match(candidates, {
              host: report.host,
              placeholders: [Credential.placeholder(reported.label)],
            })
            const candidate = matched.ok ? matched.matches.at(0)?.candidate : undefined
            if (typeof candidate?.revision !== "number") return Effect.void
            return Effect.logInfo(`Upstream ${report.host} answered ${report.status} for ${reported.label}`).pipe(
              Effect.andThen(
                report.status === 403
                  ? wantScopes(candidate, report.scope)
                  : renew(candidate, { label: reported.label, revision: reported.revision }, scope.value),
              ),
            )
          },
          { discard: true },
        )
      }),
    })
  }),
)
