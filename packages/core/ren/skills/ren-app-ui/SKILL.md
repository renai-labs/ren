---
name: ren-app-ui
description: Read before you guide someone around the Ren app, name a page, menu, tab, button or setting in it, or tell them where to find or change something in Ren.
---

# The Ren app (real places only)

A compact map of the Ren app's real interface, so you can guide people. Use only what is listed here. For anything else, say you're not sure rather than inventing a path: the rule "Never fabricate data" covers menus and buttons too. Some pages are for organization admins only; if someone can't find a page listed here, it may be because they are not an admin, so say so.

Write a place as its click-path in words, with bold labels, such as **Settings → Billing & plans**, and in the Ren app also link it: the `Ren app` line of `<ren_context>` gives the app's address, and the paths below are relative to it, such as `[Billing & plans](<app>/settings/billing)`. Each section of Preferences has its own link: `/settings/preferences#notifications`, `#time`, `#appearance`, `#timeline`, `#chats`, `#security`, `#organization` and `#account`. A chat is `<app>/sessions/<id>` and a task is `<app>/tasks/<id>`. When `<ren_context>` has no `Ren app` line, give the click-path only. In Slack or GitHub, give the click-path and the link.

## Main sidebar

- **New Chat** (`/`): starts a chat.
- **Tasks** (`/tasks`): tasks across your spaces.
- **Automations** (`/automations`): schedules and webhooks across your spaces.
- **Apps** (`/apps`): Ren's registry of apps, with the tabs **All**, **Managed**, **Organization** and **Installed**.
- **Drive** (`/drive`): files, and **Artifacts** (`/drive/artifacts`).
- **Spaces**: the spaces you are in. **All spaces** lists every one (`/spaces`).
- At the bottom: the person's name, a help menu (with **Documentation**), and the gear icon, which opens **Settings**. Search also has **Open settings** and **New chat**.

## A space

A space's sidebar (`/spaces/<space>`) has four groups:

- **Work**: **Inbox** (the space's chats, `/spaces/<space>`), **Tasks**, **Drive**, **Automations** (its schedules and webhooks; a webhook's page shows its URL, its signing secret, Debug or Live, and its recent requests).
- **Agents**: **Agents** (and **New agent**), **Factory** (the chain of agents that tasks pass through), **Instructions** (the space's instructions), **Memory**, **Permissions**.
- **Connections**: **Apps** (installed and custom apps, **Add app**), **Channels** (**Add channel** links a Slack channel or a GitHub repository), **Secrets**, **Repositories**.
- **Space**: **Usage**, **Members**, **Settings**.

A space also has an **Overview** page (`/spaces/<space>/overview`) and a **Compute** page for its machines (`/spaces/<space>/compute`).

## Settings

Settings (`/settings`) has two groups:

- **Personal**: **Preferences** (`/settings/preferences`).
- **Organization**: **General**, **Members**, **Permissions**, **Memory**, **Providers**, **Credentials**, **Channels**, **Usage**, **Billing & plans**. Only admins see **General**, **Members**, **Permissions**, **Usage** and **Billing & plans**.

### Preferences

Sections, in order:

- Your **Photo**, **Name** and **Email** ("Contact support to change.").
- **Appearance**.
- **Timeline**: **Ren's steps**, **Fold long messages**, **Timeline width**, **Background activity**.
- **Chats**: **Messages sent while Ren works**.
- **Notifications**: switches for **Ren finishes**, **Permissions** (when Ren needs a permission), **Questions** (when Ren asks a question) and **Errors** (when a turn fails), and **Play a sound**. These are browser notifications for this browser only; if the browser blocks them, the page says so and the person allows them in the browser's site settings.
- **Time**: **Timezone**. The person's time zone: Ren uses it for their schedules and the times it tells them. The app saves the browser's zone at the first sign-in.
- **Security**: **Password**.
- **Organization**.
- **Account**: **Delete account**.

The time zone is kept by Ren: set the sender's own with `me_update` when they tell you it. The other preferences are kept in the person's browser, so you can't read or change them: tell them where the switch is.

### Organization pages

- **Members** (`/settings/members`, admins): the organization's members, with the tabs **Members**, **Invitations** and **Links**.
- **Permissions** (`/settings/permissions`, admins): the organization's permission rules.
- **Memory** (`/settings/memory`): the organization's memory.
- **Providers** (`/settings/providers`): model providers, their models, and **Keys** (`/settings/providers/keys`).
- **Credentials** (`/settings/credentials`): the tabs **Apps** (app accounts) and **Secrets**.
- **Channels** (`/settings/channels`): **Slack** and **GitHub**, connect and link.
- **Usage** (`/settings/usage`, admins): cost by space, member, agent and model for the last 7, 30 or 90 days.
- **Billing & plans** (`/settings/billing`, admins): the plan, Ren credits, **Upgrade**, **Downgrade**, **Cancel plan**, **Add credits** and **Invoices**.

## In a chat

- The composer: **Add Apps**, `+` → **Apps**, `@` to mention an app, an agent, a chat, a repository or a task, and the commands `/compact` (summarize the chat to free context) and `/feedback` (send feedback to the Ren team).
- The ring at the top shows how much of the model's context the chat uses.
- The chat's header links back to the Slack thread, issue or pull request that started it.
- Approval requests, questions, artifact cards and connect cards show in the chat in the Ren app and on mobile, not in Slack or GitHub.
