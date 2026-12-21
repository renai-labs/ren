export * as Repos from "./repos.js"

import { Repositories } from "@ren/chat/repositories"
import { Effect, Schema } from "effect"
import { Binding } from "./binding.js"
import { RenApi } from "./ren.js"
import type { RenRpc } from "./rpc.js"

class RepoError extends Schema.TaggedError<RepoError>()("Repos.RepoError", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- The repositories are the selected space's, as the web app's repositories picker shows them; Ren gives each new session of the space a copy.
export const make = Effect.gen(function* () {
  const ren = yield* RenApi.Service
  const bindings = yield* Binding.Service
  const failed = (message: string) => () => new RepoError({ message })

  const current = Effect.gen(function* () {
    const client = yield* ren.client
    const spaceId = yield* bindings.space
    const space = yield* client["space-settings"]
      .get({ idOrSlug: spaceId })
      .pipe(Effect.mapError(failed("Could not read the Ren space’s repositories.")))
    return { client, spaceId, space }
  })

  const list = Effect.gen(function* () {
    const state = yield* current
    const references = state.space.settings.references
    const listings = state.space.canUpdate
      ? yield* state.client.repository.list().pipe(Effect.orElseSucceed(() => []))
      : []
    return {
      references: references.map((reference) => ({
        alias: reference.alias,
        repository: reference.repository,
        description: reference.description,
      })),
      canUpdate: state.space.canUpdate,
      githubConnected: listings.length === 0 || listings.some((listing) => listing.installed),
      candidates: Repositories.candidates(listings, Repositories.knownOf(references)).map((row) => ({
        name: row.name,
        url: row.picked.parsed.repository,
        description: row.picked.description,
      })),
    } satisfies RenRpc.RepositoryList
  })

  const add = Effect.fn("Repos.add")(function* (url: string) {
    const state = yield* current
    if (!state.space.canUpdate) return yield* new RepoError({ message: "You cannot change this space’s repositories." })
    const references = state.space.settings.references
    const parsed = Repositories.parse(url)
    if (!parsed) return yield* new RepoError({ message: `${url} is not a repository address.` })
    const problem = Repositories.problemOf(parsed, Repositories.knownOf(references))
    if (problem) return yield* new RepoError({ message: `${problem}.` })
    const added = Repositories.referencesOf(
      new Map([
        [Repositories.keyOf(parsed.repository), { parsed, description: Repositories.nameOf(parsed.repository) }],
      ]),
      references,
    )
    yield* state.client["space-settings"]
      .update({ id: state.spaceId, settings: { ...state.space.settings, references: [...references, ...added] } })
      .pipe(Effect.mapError(failed("Ren did not save the repository.")))
    return { alias: added.map((reference) => reference.alias).join(", ") }
  })

  return { list, add }
})
