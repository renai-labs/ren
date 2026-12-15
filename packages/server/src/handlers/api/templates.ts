import { TemplateCatalog } from "@ren/core/template-catalog"
import { TemplateInstaller } from "@ren/core/template-installer"
import { Session } from "@ren/core/session"
import { SessionMessage } from "@ren/schema/session/message"
import type { TemplateInstall } from "@ren/schema/template-install"
import { Effect, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const TemplateCatalogHandler = HttpApiBuilder.group(Api, "template-catalog", (handlers) =>
  Effect.gen(function* () {
    const catalog = yield* TemplateCatalog.Service
    return handlers
      .handle("template-catalog.list", () =>
        catalog.list().pipe(Effect.catchTag("Primitive.Conflict", Primitive.conflict)),
      )
      .handle("template-catalog.get", (request) =>
        catalog
          .detail(request.params.slug)
          .pipe(
            Effect.catchTags({ "Primitive.NotFound": Primitive.notFound, "Primitive.Conflict": Primitive.conflict }),
          ),
      )
  }),
)

export const TemplateInstallHandler = HttpApiBuilder.group(Api, "template-install", (handlers) =>
  Effect.gen(function* () {
    const installer = yield* TemplateInstaller.Service
    const sessions = yield* Session.Service
    return handlers.handle("template-install.preview", Primitive.create(installer.preview)).handle(
      "template-install.apply",
      Primitive.create((actor, input: TemplateInstall.Apply) =>
        Effect.gen(function* () {
          const receipt = yield* installer.apply(actor, input)
          if (!actor.agent || !receipt.onboardingAgentId) return receipt
          const tasks = receipt.created.filter((item) => item.kind === "task")
          const chat = yield* sessions
            .create(actor, {
              id: Session.ID.create(),
              spaceId: receipt.spaceId,
              agentId: receipt.onboardingAgentId,
              message: {
                id: SessionMessage.ID.create(),
                text: ["Walk me through these setup tasks in order:", ...tasks.map((task) => `- ${task.name}`)].join(
                  "\n",
                ),
              },
            })
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("Could not open the template setup chat", error).pipe(Effect.as(undefined)),
              ),
            )
          return chat ? Struct.assign(receipt, { onboardingSessionId: chat.id }) : receipt
        }),
      ),
    )
  }),
)
