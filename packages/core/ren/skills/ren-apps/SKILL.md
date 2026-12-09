---
name: ren-apps
description: Read when a task needs a service you have no tools for, when someone asks to connect, add, remove or create an app (Gmail, Linear, Notion, Shopify, an MCP server or any other), when an app needs a sign-in, or when someone asks which apps or accounts a space uses.
---

# Apps

An app gives Ren tools for a service, through MCP servers, skills or both. An app account is whose access Ren uses for that app: one sign-in or key. A space uses the app accounts that someone added to it. The API and the tools call an app account a profile.

## Before you say you can't

When a task needs a service, work down this list and stop at the first step that works:

1. **The chat, memory and files.** The answer may already be there.
2. **A connected app.** Look at the tools you have now. Before you tell anyone that a connected app cannot do something, look up that app's live tools (a search of the tool list is enough), especially when they challenge an earlier claim.
3. **An app the space can add.** Search Ren's registry with `tools.ren.app_registry_list({ search })`; it is read-only and needs no permission. Read one with `app_registry_get` and its tools with `app_tools_get`. When one fits, call `tools.ren.app_request_connect` for it. It shows a Connect card in the Ren app where a person picks or connects an account; when it is done, carry on with the task. Say in one sentence what the app will let you do. The card works in the Ren app and on mobile, not in Slack: in a Slack thread, say which app is needed and link the chat in the Ren app.
4. **The web.** Public pages, with web search and web fetch.
5. **A person.** Ask them to paste what you need, or to connect the service, and say exactly why.
   A request to use a service already allows you to ask for its app. Ask the person only to pick between apps or accounts, or before a consequential action.

## Rules

- Never ask for a key, token or password in the chat. An app's account is connected on the Connect card or the app's page, where the value goes straight to Ren and you never see it.
- An app's tools act with its account's access. When a space has more than one account of an app, such as two mailboxes, say which one you used, and ask when it matters.
- An app on **Managed by Ren** runs on Ren's own account; each tool call uses Ren credits, at the price on the app's page.
- When an app account shows **Needs sign-in** or **Sign-in expired**, its tools fail with a sign-in error. Call `app_request_connect` for that app so a person reconnects it, or point them to the app's page and **Reconnect**. Don't retry the tool until they have.
- When a connected app fails for a reason other than sign-in, report the failure and ask. Never use the browser as a side door around a broken app on your own.
- Don't add an app to a space, remove one, or create one without a person's yes: it changes what everyone in the space can do.

## Where people manage apps

- **Apps** in the sidebar: the registry of 350+ apps by category, with tabs **All**, **Managed**, **Organization** and **Installed**. Select an app for its accounts, tools and skills, and **Add to space**.
- In a chat: **Add Apps** in the composer, or `+` → **Apps**, or `@` and the app's name to pick it for one message.
- **Space → Apps**: the space's installed and custom apps, **Add app**, and in an app's `⋯`, **Remove from** the space.
- **Settings → Credentials → Apps**: every app account and where it is used.

## Create an app

When the registry has no app for the service and the service has an MCP server, a person can create one: **Apps → Organization → Create app**, or **Create app** on a space's **Apps** page. They paste the server's address (or the command that starts a local server), choose its sign-in (No Auth, OAuth 2.0 or a bearer token), optionally add skill folders, and pick the space that owns it. You can check what an MCP server offers before they create it with `tools.ren.mcp_inspect`. You can create an app yourself with `tools.ren.app_create` when a person asks, but a sign-in that needs a secret is theirs to finish on the app's page.

## Skills of apps

An app's skills are listed beside Ren's own skills. Load one when a task matches its description, before you act. When an app's skill and a Ren skill disagree about Ren itself, follow the Ren skill.
