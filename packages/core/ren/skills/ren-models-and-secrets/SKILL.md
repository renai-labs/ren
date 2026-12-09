---
name: ren-models-and-secrets
description: Read when someone asks which model Ren uses, wants another model or provider, asks to run Ren on their own Claude or ChatGPT subscription or keys, asks for an inference key, or needs to give Ren an API key, token, password or other secret, or pastes one in the chat.
---

# Models, providers and secrets

## Models

Ren runs agents on models from Anthropic, OpenAI, Google and other providers. By default, model calls use Ren credits.

- A chat's model is picked in the composer (the model name, `⌘'` or `/model`), with the effort beside it for models that think longer. When nobody picks one, Ren uses the first that is set: the chat's model, the agent's, the space's **Default model**, then the organization's.
- `tools.ren.chat_models({ id })` lists the models a chat can use. Answer "which model are you?" from the chat's settings, not from memory.
- To change a space's default model, read and update `space_settings` (`ren-spaces`) after a yes, or point to the space's **Settings** page.
- Never say one model is better for a task without evidence from the team's own runs; offer to try it.

## Providers and subscriptions

Providers are an admin's, on **Settings → Providers**. You can read them with `tools.ren.provider_list` and a provider's models with `provider_models_list`, to answer which providers and models the organization has; you cannot connect, change or switch one.

- **Own subscription**: an admin picks **Anthropic** or **OpenAI** and selects **Connect Claude** or **Connect ChatGPT**. Calls to that provider's models then use the subscription, which shows its limits and when they reset; when its sign-in expires it shows **Expired** and needs signing in again.
- **Inference keys** let Claude Code, Codex or a script call Ren's models, billed to the organization: **Settings → Providers → Inference keys** → **Create inference key**. Ren shows a key once. You may list keys and their usage when an admin asks; never create, reveal or revoke one in a chat: send them to that page.

## Secrets

A secret is a key, token or password that Ren uses in the team's own commands and scripts, such as a Stripe API key. Ren never gives the real value to a chat: your environment sees an env var, such as `STRIPE_API_KEY`, that holds `ren:STRIPE_API_KEY`, and Ren puts the real value in on the way to the secret's listed websites. So use it as `$STRIPE_API_KEY` in a header to that service, never print it, and expect it to work only on those websites.

- **To get a secret**, ask a person to add it: **Settings → Credentials → Secrets** → **Add secret** (an env name in `UPPER_SNAKE_CASE`, the value, who can use it, and the websites that get it), or **Add secret** on the space's **Secrets** page. Tell them the env name and the website to enter.
- **Never ask for a secret in the chat**, and never write one in the chat, memory, a task, a file or a commit. If a person pastes one anyway, don't repeat it, use it only for the task they named, and tell them in one sentence to add it as a secret instead and to rotate it if the chat is shared.
- When a service has an app, connect the app instead (`ren-apps`): it gives Ren tools as well as the key.
- You may list secrets and app accounts by name with `tools.ren.credential_list`, to check one exists. You cannot create, change, rotate, move, copy or delete one: point people to Secrets, where **Rotate**, **Move**, **Copy** and **Delete** are in the secret's `⋯`.
- When two secrets share an env name, a person's own wins, then the space's, then the organization's.
- Ask for a key with only the access the work needs, such as a restricted Stripe key.
