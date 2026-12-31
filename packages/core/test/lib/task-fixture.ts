export * as TaskFixture from "./task-fixture.js"

import { Shared } from "@ren/brain/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import type { Agent } from "@ren/schema/agent"
import type { Session } from "@ren/schema/session"
import type { Space as SpaceSchema } from "@ren/schema/space"
import type { Task as TaskSchema } from "@ren/schema/task"
import type { TaskActivity as Activity } from "@ren/schema/task-activity"
import { and, eq, isNull } from "drizzle-orm"
import { Effect, Layer } from "effect"
import { Access } from "../../src/access.js"
import { EgressControl } from "../../src/egress-control.js"
import { GitHubApp } from "../../src/github-app.js"
import type { Actor } from "../../src/actor.js"
import { BrainProvider } from "../../src/brain-provider.js"
import { BrainRegistry } from "../../src/brain-registry.js"
import { ChannelNotice } from "../../src/channel-notice.js"
import { Label } from "../../src/label.js"
import { Models } from "../../src/models.js"
import { PullRequest } from "../../src/pull-request.js"
import { SessionRunner } from "../../src/session/runner.js"
import { Space } from "../../src/space.js"
import { SpaceMember } from "../../src/space/member.js"
import { Task } from "../../src/task.js"
import { TaskCard } from "../../src/task-card.js"
import { TaskActivity } from "../../src/task/activity.js"
import { TaskComment } from "../../src/task/comment.js"
import { TaskFiles } from "../../src/task/files.js"
import { View } from "../../src/view.js"
import { Onboarding } from "../../src/onboarding.js"
import { testEffect } from "./effect.js"
import { Host } from "./host.js"
import { Seed } from "./seed.js"
import { ModelsStub } from "./models-stub.js"

export const harness = (
  cards: Layer.Layer<TaskCard.Service, never, Database.Service> = TaskCard.layerNone,
  notices: Layer.Layer<ChannelNotice.Service, never, Database.Service> = ChannelNotice.layerLog,
  pulls: Layer.Layer<PullRequest.Service, never, Database.Service> = PullRequest.layer.pipe(
    Layer.provide(GitHubApp.layerNone),
  ),
) => {
  const stub = Shared.stub()
  const configured = Shared.access({ stub: Shared.apiKey("sk-configured") }, stub.url)
  const models = Layer.succeed(
    Models.Service,
    ModelsStub.of({
      catalog: () => Effect.succeed(Models.catalog(configured)),
      providers: () => Effect.succeed(Models.registrations(Models.catalog(configured))),
      baseUrls: Effect.sync(() => Models.catalog(configured).endpoints.map((endpoint) => endpoint.baseUrl)),
      closed: () => Effect.succeed({}),
      brainAccess: () => Effect.succeed(configured),
    }),
  )
  const layerOn = <E, R>(
    host: Layer.Layer<Layer.Success<ReturnType<typeof Host.cloudflareLayer>> | BrainProvider.Registry, E, R>,
  ) =>
    Layer.mergeAll(Task.layer, TaskComment.layer, TaskActivity.layer, Label.layer, View.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Space.layer.pipe(Layer.provide(Onboarding.layer)),
          SpaceMember.layer,
          SessionRunner.layer,
          TaskFiles.layerNone,
          notices,
          cards,
          pulls,
        ),
      ),
      Layer.provideMerge(BrainRegistry.layer),
      Layer.provideMerge(host),
      Layer.provideMerge(Layer.mergeAll(Access.layer, EgressControl.layerNone)),
    )
  return {
    stub,
    // oxlint-disable-next-line ren/no-comments -- The same services, with a brain that the test itself serves at url.
    layerAt: (url: string) =>
      Layer.fresh(
        layerOn(
          Host.cloudflareLayer({ CELL_URL: url }, models, Host.noTemplates).pipe(
            Layer.provideMerge(BrainProvider.layer([])),
          ),
        ),
      ),
    it: testEffect(layerOn(Host.layer({}, models)).pipe(Layer.provideMerge(Testing.layer))),
  }
}

export const sessions = (taskId: TaskSchema.ID) =>
  Effect.flatMap(Database.Service, (database) =>
    database.db
      .select({ sessionId: Database.Schema.task_session.session_id, agentId: Database.Schema.task_session.agent_id })
      .from(Database.Schema.task_session)
      .where(eq(Database.Schema.task_session.task_id, taskId)),
  )

export const page = { page: 1, pageSize: 50 }

export const kinds = (activity: { readonly items: ReadonlyArray<Activity.Info> }) =>
  activity.items.map((item) => (item.type === "event" ? item.event.data._tag : "comment"))

export const actingAs = (actor: Actor.Info, spaceId: SpaceSchema.ID, agentId: Agent.ID, sessionId: Session.ID) => ({
  ...actor,
  agent: { agentId, sessionId, spaceId, fence: null },
})

export const org = Effect.gen(function* () {
  const database = yield* Database.Service
  const spaces = yield* Space.Service
  yield* Seed.ren()
  const organizationId = yield* Seed.organization()
  const ada = yield* Seed.actor(organizationId, "member")
  const grace = yield* Seed.actor(organizationId, "member")
  const admin = yield* Seed.actor(organizationId, "admin")
  const factory = yield* spaces.create(ada, { name: "Factory" })
  const eng = yield* spaces.create(grace, { name: "Eng" })
  const slug = (yield* database.db
    .select({ slug: Database.Schema.organization.slug })
    .from(Database.Schema.organization)
    .where(eq(Database.Schema.organization.id, organizationId))).at(0)?.slug
  const ren = (yield* database.db
    .select({ id: Database.Schema.agent.id })
    .from(Database.Schema.agent)
    .where(and(eq(Database.Schema.agent.name, "ren"), isNull(Database.Schema.agent.organization_id)))).at(0)?.id
  if (!slug || !ren) return yield* Effect.die(new Error("The seed wrote no organization or ren agent"))
  const agent = (name: string, spaceId: SpaceSchema.ID = factory.id) =>
    Seed.agent({ organizationId, spaceId }, name, { isSubagent: false })
  const agentIn = Effect.fnUntraced(function* (actor: Actor.Info, spaceId: SpaceSchema.ID) {
    const agentId = yield* agent("build", spaceId)
    const sessionId = yield* Seed.session({ organizationId, spaceId, createdBy: actor.userId })
    return actingAs(actor, spaceId, agentId, sessionId)
  })
  return { organizationId, prefix: slug.toUpperCase(), ren, ada, grace, admin, factory, eng, agent, agentIn }
})

export const governed = Effect.gen(function* () {
  const spaces = yield* Space.Service
  const o = yield* org
  const session = (agentId: Agent.ID) =>
    Seed.session({ organizationId: o.organizationId, spaceId: o.factory.id, createdBy: o.ada.userId }).pipe(
      Effect.map((sessionId) => actingAs(o.ada, o.factory.id, agentId, sessionId)),
    )
  const plan = yield* o.agent("plan")
  const build = yield* o.agent("build")
  const review = yield* o.agent("review")
  const qa = yield* o.agent("qa")
  yield* spaces.update(o.ada, o.factory.id, {
    factory: {
      maxHandoffs: 20,
      agents: [
        { agentId: plan },
        { agentId: build, to: [{ agentId: review }] },
        { agentId: review, to: [{ agentId: qa }, { agentId: build, max: 1 }] },
        { agentId: qa, finish: true, to: [{ agentId: build, max: 1, else: review }] },
      ],
    },
  })
  return {
    o,
    plan,
    build,
    review,
    qa,
    builder: yield* session(build),
    reviewer: yield* session(review),
    tester: yield* session(qa),
  }
})
