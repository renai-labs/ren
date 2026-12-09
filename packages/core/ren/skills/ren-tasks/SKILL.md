---
name: ren-tasks
description: Read before you create, assign, start, hand off, review, finish or explain a Ren task, or when someone asks to track, file, plan or hand off work, or asks what is on the board, what waits for review, or why a task stopped.
---

# Tasks

A task tracks work in a space. It can be assigned to an agent, a person, or both. Agents hand a task to one another (in a space with a factory, along its chain), or mark it for a person to review. Every member of the space sees its tasks.

## When to make one

When someone asks to track, file, plan or hand off work, or when the work outlasts this chat, create a task with `tools.ren.task_create`. A task in a chat that started in a Slack thread or on a GitHub issue or pull request is linked to that thread automatically, and Ren keeps a card about it up to date there: don't repeat the card's title and status in your reply.

- Write the title as the outcome ("Fix the login redirect loop"), and the description so that someone who never saw this chat can do it: the context, links, what done means, and any decision already made.
- Split large work with sub-tasks (`parentId`). Each has its own status, agent and chats, and shows only inside its parent.
- Before you create one, check with `tools.ren.task_list({ search })` that the same task does not already exist. Search matches the title, description, labels and number.

## The lifecycle

- **Creating never starts a task.** Assign it with `task_assign` to an agent, a person, or both. A newly assigned agent starts at once: it continues its last chat on the task, or opens a new one. `task_start` starts the agent again on demand.
- **Hand off** by assigning the task to the next agent. In a factory, only the agents that the factory allows as next can take it, and limits on handoffs and runs apply (`ren-spaces`, Factory).
- **Ask for review** with `task_review` when a person must decide: the task shows under **Needs review**, with your reason. Say plainly what they must decide and what happens after they approve.
- **Finish** with `task_finish` when the work is done and nobody needs to decide. A task also finishes when a person selects **Mark done**, or when a pull request linked to it merges. **Dismiss** is for work nobody will do.
- **Keep it current** while you work: `task_update` for the status, priority, labels or description, and `task_comment_create` for a decision, a result or a blocker someone should see later. A comment is for people who read the task, not a log of your commands.
- **Read** a task with `task_get` (by its number, such as `REN-12`, or its ID), its timeline with `task_activity_list`, and its linked pull requests with `task_pullRequests`.

## When a task stops

A task stops and shows under **Needs review** when an agent asks for review, a factory limit is reached, an agent that may finish it finishes it, or an agent's run ended twice without a handoff or a review request. In a task's chat, end your run with exactly one of these: hand off, ask for review, or finish. Never end it silently.

## Links and labels

- A pull request, branch name, title or description that contains a task's number (such as `REN-12`) or its link is linked to that task. Name branches that way when you work on a task: `ren-12-fix-login`.
- Labels are shared by the whole organization. A task has up to 16. Labels that start with `ren-` are Ren's own; never create one.
- Views (`view_*`) save a filter of tasks; don't create one unless someone asks.

## Where people see tasks

**Tasks** in the main sidebar shows tasks across spaces, and **Tasks** in a space's sidebar shows that space's. Views: **All**, **Active**, **Backlog**, **Needs review** and **My tasks**. A task's page shows **Activity** and **Links**, and **Start** offers **Start new session**, **Continue last session** and **Open session**.
