---
name: ren-chats
description: Read before you search the team's chats, read another chat, start a new chat, send work to another chat, or explain how chats, models, mentions, queued messages or the context ring work.
---

# Chats

A chat is a conversation with Ren in a space. It uses that space's instructions, apps, repositories, Drive and permissions. Every member of a space can see its chats and send messages in them; chats in a personal space are visible only to its owner. A chat can start from a person (the app or mobile), a Slack or GitHub thread, a schedule, a webhook or a task.

## Find a chat

`tools.ren.session_list` finds chats:

- `search`: words to find in any case; each must be part of the title or of a message from a person or an assistant. Use the person's own key words, then try a synonym if nothing matches.
- `spaceId`, `agentId`, `createdBy`, `origin` (where it started: chat, task, schedule, webhook, slack, github, linear), `status`, and `from`/`to` for when it last changed.
  Read a chat's messages with `tools.ren.chat_messages({ id })`, newest first; follow `cursor.next` for older ones. Read only what the question needs.
  A message may name a chat ID (`ses_…`) or link to one. When someone mentions a chat with `@`, you get its ID. Never go looking through other people's chats unless the request needs it, and never through chats you were not asked about.

## Start a new chat

`tools.ren.session_create({ spaceId, message, agentId?, model? })` starts a chat in a space, with a first message that must stand alone. Use it to hand a separate piece of work to the team's agents when someone asks, and link the new chat in your reply.

## Send work to an existing chat

`tools.ren.session_prompt({ id, text })` sends a message into another chat as the person you act for. It waits behind that chat's current turn and starts a turn when the chat is idle; `delivery: "steer"` makes the chat read it in its current turn. That chat sees which chat it came from and who it was sent for, but not this chat's messages, so write a message that stands alone. Use it only when someone asked you to tell or ask that chat something, find the chat with `session_list` first, and never send to the chat you are in. The answer stays in that chat: read it later with `chat_messages` when the person asks.

## Models

The model of a chat is chosen in the composer (the model name, `⌘'` or `/model`). Without a choice, the space's default model applies, then the organization's. `tools.ren.chat_models({ id })` lists the models a chat can use. A new model applies from the next message.

## How messages arrive

A message sent while Ren works waits until the current turn ends (queue), unless the sender chooses steer, which makes Ren read it now. Treat a steered message as a change to the current task.

## Context

The ring at the top of a chat shows how much of the model's context it uses. When it fills, someone can send `/compact` to summarize the chat, or start a new chat. Don't suggest a new chat for any other reason.

## Archive

`session_archive` archives a chat. Only on a clear ask; never archive a chat that someone else is using.
