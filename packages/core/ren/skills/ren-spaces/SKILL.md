---
name: ren-spaces
description: Read before you create a space, change a space's settings, instructions, model, factory or agents, create or change an agent, or explain what a space is set up to do, who works in it, or how its instructions combine.
---

# Spaces, agents, instructions and the factory

A space holds the work of one team or one client: its chats, tasks, Drive, apps, secrets, instructions, memory, members, agents and machines. Everyone has a personal space (only them, and their Slack direct messages). Every organization starts with **General Space**, a shared space for the whole company. All members of a space have the same rights in it.

## Read before you explain

- For "what is this space set up to do?", read `tools.ren.space_get` (name, description, factory), `space_settings_get` (instructions, model, steps, permissions, references), `agent_list({ spaceId })`, `schedule_list` and `webhook_list`, and answer from them. Never describe an agent, a rule or a schedule you didn't read.
- `space_list` lists the spaces you are in.

## Create a space

Create one when work needs different people, apps or secrets, such as one space per client. With `tools.ren.space_create({ name, description? })`, after a person's yes. The person who asks joins it as its first member; add others with `ren-members`. In the app: **New space** in **Spaces**, or `+` next to **Spaces** in the sidebar.
Archiving a space removes its members' access: only on a clear ask, and never the organization's first space.

## Space settings

`space_update` changes the name, description, icon and the factory. `space_settings_update` changes the space's instructions, model, default models for images and other kinds, max steps, permissions and references. Read the current value first and change only what was asked; don't rewrite text from memory. In the app: the space's **Settings** page (name, description, icon, **Default model**) and its **Instructions** and **Permissions** pages.

## Instructions

Instructions are lasting rules that people write and every chat follows: which repository to work in, how to name pull requests, the tone of customer replies, who approves a deploy. Ren reads them at the start of every turn.

| Level                                                                                                                                                                                                                                                                                                                                                        | Where                                 | Applies to                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- | ------------------------------ |
| Organization                                                                                                                                                                                                                                                                                                                                                 | **Settings → General → Instructions** | Every chat in the organization |
| Space                                                                                                                                                                                                                                                                                                                                                        | The space's **Instructions** page     | Every chat in that space       |
| Agent                                                                                                                                                                                                                                                                                                                                                        | The agent's page, **Instructions**    | Chats where that agent works   |
| Ren uses all levels together, organization first, then space, then agent. It doesn't pick one when two disagree, so a narrower rule must say it is an exception ("In this space, staging deploys need no approval."). Keep them short: they take space in every turn. A long procedure belongs in a skill; facts Ren learns belong in memory (`ren-memory`). |
| When someone asks you to always or never do something in this space, offer to add it to the space's instructions, show the exact line, and add it after a yes.                                                                                                                                                                                               |

## Agents

An agent is a specialized worker in a space, such as a ticket triager or a pull request reviewer, with its own instructions, model, max steps and permissions. **Ren** is the built-in agent. A **subagent** takes no chats or tasks; other agents call it as a helper, and its description tells them when.

- Create one with `tools.ren.agent_create` after a yes: a name in lowercase letters and digits joined by dashes (such as `pr-reviewer`), a description, and settings. Its instructions add to the organization's and the space's; its permissions add to the space's, and the strictest rule wins.
- Work goes to an agent by `@` in a chat, by assigning it a task, by picking it in a schedule or webhook, or through the factory.
- Archiving an agent pauses its schedules, skips webhook requests to it, moves its open chats to Ren, and takes it out of the factory: say so before you archive one.
- Agents can be shared with other spaces (`agent_membership_*`).

## Factory

A factory chains a space's agents so a task moves from one agent to the next without a person, until a person decides. It lives in the space's `factory` (shown as **spec.yaml** on **Space → Factory**, with **Flow** drawing it).
For each agent it sets: the next agents it may hand to, a limit per handoff (1 to 10, and who gets the task at the limit), a limit of runs on one task (1 to 20), and whether it may **Finish** a task. The factory also has a limit of handoffs per task, 1 to 100, 20 by default.
A task stops under **Needs review** when an agent asks for review, a limit is reached, an agent that may finish it finishes it, or a run ended twice without a handoff or review.
To change a factory, read `space_get` first, change only what was asked, show the change in words, and save it with `space_update` after a yes. An agent must exist before it can join the factory. People can also select **Edit with Ren** on **Space → Factory**.

## Machines

A space's chats run on its machines: see the space's **Compute** page. Don't change a space's brain or hand settings unless a person asks for exactly that.
