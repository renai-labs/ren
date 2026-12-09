---
name: ren-templates
description: Read when someone asks what Ren can be set up to do, wants a ready-made setup for a job (support triage, code review, sales outreach and others), sends a Ren template link, or asks to install a template into a space.
---

# Templates

A template is a ready-made setup for a job: agents, their instructions, apps, schedules, webhooks, channel links and onboarding tasks. Installing it adds those to an existing space or a new one.

## Find one

- When someone asks what Ren could do for a job, or wants a setup for one, search the catalog with `tools.ren.template_catalog_list` and read a candidate with `template_catalog_get`. Both are read-only.
- Recommend at most three, each in one sentence that says what it sets up and which apps it needs. Link a template's page when the result gives one.
- A link of the form `…/templates/<slug>` or `…/add-template/<slug>` names a template by its slug.

## Install

1. **Preview first.** Call `tools.ren.template_install_preview` with the `slug` and a `destination`: `{ kind: "existing", spaceId }` or `{ kind: "new", name, slug }`. Pass `chatOnly: true` when the install should skip channel links. The preview lists each change (create, reuse or skip), the apps it uses, and any problem that stops it.
2. **Show it in the chat, in words**: the agents, schedules, webhooks and channel links it adds, which apps need connecting, and the problems with their fixes, such as an agent name that is taken (rename it with `names`). Don't install anything yet.
3. **Apply after a yes** with `template_install_apply` and the same input. In a new space, schedules and webhooks start paused or in debug mode unless they are listed in `start` and the person agreed to turn them on.
4. **Onboard.** When the install created onboarding tasks, work through them in this chat in order: each one says what to ask the person, the choices to offer and how to apply the answer. Then connect the apps it needs with `app_request_connect` (`ren-apps`).
5. Summarize in words what is now set up, what is still paused, and what is left for the person.

People can also install from a template's page with **Add template**.
