export * as FakeChannelProvider from "./fake-channel-provider.js"

import { Effect, Option } from "effect"
import { ChannelProvider } from "../../src/channel-provider.js"

export const ready = {
  id: "pull_request_ready",
  title: "Review ready pull requests",
  description: "A pull request that is ready for review.",
  defaultPrompt: "Review this pull request.",
}

export const make = (
  id: ChannelProvider.Provider["id"],
  places: ReadonlyArray<ChannelProvider.Place>,
  triggers: ChannelProvider.Provider["triggers"],
): ChannelProvider.Provider => ({
  id,
  triggers,
  verify: () => Effect.void,
  parse: () => Effect.succeed({ _tag: "Ignore", reason: "a test" }),
  fetchFile: () => Effect.fail(new ChannelProvider.FileUnavailable({ message: "No files in tests" })),
  context: () => Effect.succeedNone,
  linkOf: () => Option.none(),
  send: () => Effect.succeedNone,
  progress: () => Effect.void,
  email: () => Effect.succeedNone,
  installUrl: () => "https://provider.test/install",
  completeInstall: () => Effect.fail(new ChannelProvider.InstallFailed({ message: "No installs in tests" })),
  changedOnProvider: () => false,
  revoke: () => Effect.void,
  places: () => Effect.succeed(places),
  place: (_workspace, placeId) => Effect.succeed(Option.fromNullishOr(places.find((place) => place.id === placeId))),
  announce: () => Effect.void,
})
