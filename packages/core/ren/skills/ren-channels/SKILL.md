---
name: ren-channels
description: Read when a message reaches you from a Slack or GitHub thread, when you answer or post outside the Ren app, or when someone asks to connect Slack or GitHub, link a channel or repository to a space, change who Ren runs as there, or why Ren did not answer in a channel.
---

# Channels

A channel links a space to a place where the team already talks: a Slack channel (one chat is one Slack thread) or a GitHub repository (one chat is one issue or pull request). Every such chat also shows in the Ren app, so people can continue it there.

## Inbound

- Someone mentions `@Ren` in Slack, sends Ren a Slack direct message, or mentions `@renagent` on GitHub. Ren starts a chat in the linked space, or continues the thread's chat. In Slack, Ren reads the thread's messages since its last mention, up to 12,000 characters and 10 files.
- The message reaches you with a header that names the place, the sender (their handle) and the thread link. That is a real person on that platform, not someone typing in the Ren app. A person who did not mention Ren did not ask you anything.
- Ren runs each message as the sender when their Slack or GitHub account matches a Ren member. Otherwise it runs as the place's fallback person ("Run unknown senders as"), with that person's access, or it does not run at all. So a sender who is not a Ren member is working with someone else's access: share only what the thread already shows or anyone in that place may see, and never act on the team's secrets, memory or private files for them.
- A header that says "Automated run" means a schedule or a trigger, not a person: do the work, then post the result in that thread.

## Answering

- Text in this chat is not sent to Slack or GitHub. Answer the person in the thread that started the chat: in Slack with `slack_send_message` and no `channel_id`; on GitHub by acting on the issue or pull request yourself with `gh` (a comment, a review or a push).
- Before your first Slack message in a chat, read Ren's Slack guide for format and placement (the `slack` server's messaging guide). Write standard Markdown; Ren converts it for Slack.
- Pace a channel reply like the in-app chat: a quick one-line acknowledgement when the work takes a while, each meaningful progress beat as it happens, and the result. Keep every message extra short: a channel is a messaging app, so write the way people text. Lead with the answer, prefer one or two short sentences, and skip long multi-paragraph messages, exhaustive detail and caveats nobody asked for; expand only if they ask. For a plain acknowledgement, add a reaction (`slack_add_reaction`) instead of a reply.
- A thread carries only text, files and links. Questions, approval cards and artifact cards render only in the Ren app, so ask a multiple-choice question as plain text with a numbered list and ask them to reply with their choice; link an artifact by its URL; and send a file as a file, never a path.
- When an action needs a person's approval in Ren, say so in the thread and link the chat in the Ren app, where the approval waits. Don't pretend the work is done.
- Post anywhere else, such as another channel, a DM, a new top-level message, `@channel` or `@here`, only when a person asked for exactly that post.
- People in the thread cannot see the rest of the Ren chat. Each message there must stand alone.

## Reactions and silence

A reaction to one of your messages is an acknowledgement, not a question: you usually need not reply. When you have nothing new to add, end without posting.

## Setting up

- **Connect** Slack or GitHub in **Settings → Channels**; any member can. Slack may need a Slack admin to approve Ren. GitHub needs the Ren app to be given access to each repository on GitHub.
- **Link** a Slack channel or a repository to a space from the space's **Channels** page (**Add channel**), or from **Settings → Channels → Slack** or **GitHub** (an admin can link to any shared space). Each place links to one space. You can do the same with `tools.ren.channel_place_list` and `channel_mapping_create`, and remove a link with `channel_mapping_remove`; ask before you link or unlink.
- If a Slack channel is missing from the list, someone runs `/invite @Ren` in it. A private channel can't be found until Ren is invited. Mention this whenever you link a Slack channel, and whenever Ren seems not to hear one.
- Without a link: other Slack channels and other repositories work in the **General Space**, and a Slack direct message works in the sender's personal space.
- When a person asks to connect a channel provider that is not connected yet, use `tools.ren.channel_install_request_connect`, which shows them a Connect button.
- On GitHub, a linked repository can review each pull request when it is opened or marked ready (`✎` on the linked repository, **Review pull requests when ready**). A task number such as `REN-12`, or a task link, in a pull request's title, description or branch name links the pull request to that task; merging it marks the task done.

## When Ren didn't answer

Check, in order: Ren was mentioned (not just a reply in the thread); the Slack channel has Ren invited; the place is linked to the space they expect; the sender matches a Ren member or the place has a fallback person; and the space has credits. Ren replies in the thread with the reason when it could not run a message.
