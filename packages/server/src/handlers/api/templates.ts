import { TemplateCatalog } from "@ren/core/template-catalog"
import { TemplateInstaller } from "@ren/core/template-installer"
import { Effect } from "effect"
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
    return handlers
      .handle("template-install.preview", Primitive.create(installer.preview))
      .handle("template-install.apply", Primitive.create(installer.apply))
  }),
)
