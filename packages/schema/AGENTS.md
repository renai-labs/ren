# @ren/schema

- Dependency direction: `@ren/schema` <- `@ren/protocol` / `@ren/db` / `@ren/core` <- `@ren/server`. Schema imports nothing from Ren.
- Keep the package browser-safe: no Node, Bun or platform APIs.
- One module per domain, starting with a self-namespace export (`export * as Pod from "./pod.js"`), re-exported from `src/index.ts`.
- Exported schemas use PascalCase (`Info`, `ID`, `Status`). Do not add aliases such as `PodSchema`.
- Pair each struct with a same-name interface: `export interface Info extends Schema.Schema.Type<typeof Info> {}`.
- Give every exported schema a stable, domain-qualified identifier: `.annotate({ identifier: "Pod.Info" })`.
- Prefixed IDs use `Identifier.make("pod", "Pod.ID")`: a branded `<prefix>_<ULID>` schema with a `create()` static. Prefixes are unique across Ren.
- Contracts are readonly. Do not use `Schema.Any` or `Schema.Unknown` in contracts unless the payload is genuinely opaque.
- A primitive declares itself with `Primitive.define`: singular kebab-case `name`, `plural`, `id`, `info`, and only the operations it supports. List input spreads `Pagination.fields(defaultPageSize)`, and its page is `Pagination.Page(Info)` annotated `<Name>.Page`. Writes return `Info` or a `WriteResult`; annotate `WriteResult.Secret(Info)` as `<Name>.<Result>`.
- `Template.Fragment` is `Infra.SpaceDeclaration` with template rules. To let a template add a new kind of resource, add it to native IaC first; the fragment gets it from there. Then handle it in the `sections` table of `@ren/core/template-installer`, which fails typecheck until you do. A template that is not a space template is a new `Template.Entry` `kind`. Content that runs once at install and is not a space resource, such as the listing and onboarding tasks, belongs on `Template.Entry`, outside the fragment.
