export * as OpenCodeConfinement from "./confinement.js"

import { Global } from "@opencode/util/global"
import { Effect, type Option } from "effect"
import { dirname } from "node:path"
import { ChatHand } from "../../chat-hand.js"
import type { ChatSettings } from "../../chat-settings.js"
import type { RenPlugin } from "./plugin.js"

// oxlint-disable-next-line ren/no-comments -- The home folders of the machines that Ren makes.
const homes = ["/home/user", "/root"]

// oxlint-disable-next-line ren/no-comments -- What the file tools reach beside a chat's folder: package caches, and where OpenCode writes long output. The rest of /tmp is no place for a chat's work, because it stays behind when the chat goes to another machine. A person's own computer has no limit: its owner chose who can use it.
export const make = (
  settings: Option.Option<Pick<ChatSettings.Interface, "chats">>,
  options: { readonly home?: string } = {},
): RenPlugin.ConfinementOf => {
  const caches = [...new Set([...homes, ...(options.home ? [options.home] : [])])].flatMap((home) =>
    [".bun", ".npm", ".cache"].map((name) => `${home}/${name}/`),
  )
  const allow = [
    ...caches,
    ...[Global.Path.data, Global.Path.cache, Global.Path.config].map((path) => `${path}/`),
    "/tmp/opencode-shell-",
  ]
  return (chat) =>
    Effect.map(ChatHand.pulled(settings, chat.sessionId), (hand) =>
      hand?.isDevice ? undefined : { workspace: dirname(chat.folder), allow },
    )
}
