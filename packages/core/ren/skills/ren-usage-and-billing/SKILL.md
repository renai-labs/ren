---
name: ren-usage-and-billing
description: Read when someone asks about Ren usage, cost, credits, limits, their plan, invoices, prices or billing, says Ren ran out of credits, or wants their schedules, webhooks and agents to use less.
---

# Usage and billing

Answer questions about usage, credits, plans and billing from real numbers, and suggest ways to use less.
Never state a cost, a credit balance, a price or a date that a tool, the Ren app or the person didn't give you.

## What you can see

- `tools.ren.session_usage({ id })` gives what one chat used. That is the only usage you can read yourself.
- `tools.ren.billing_get()` gives the organization's plan and its Ren credits, and `billing_plan_list` the plans on offer, when the person may see billing. `billing_invoice_list` lists invoices.
- Usage for the organization or a space, split by space, member, agent and model, is on Ren's Usage pages, which you cannot read. Send the person there: **Settings → Usage** for the organization (admins only), or **Usage** in the space's sidebar for one space. The period can be the last 7, 30 or 90 days.
  If a tool says the person may not see something, say so and name who can: an organization admin.

## Look first

1. For "how much is left" or "can we keep working", read `billing_get` once and answer from it.
2. For "what did this chat cost", read `session_usage` for that chat.
3. For "what used it" or "why did we run out", read the space's schedules (`schedule_list`) and webhooks (`webhook_list`), and point the person to the Usage page for the split by space, member, agent and model. Look for schedules that run often, run at night or on weekends, or do the same work twice.
4. That is usually enough. Every read uses usage too.

## Report

Start with the answer, in the words the tool or the Ren app uses, such as "Ren credits", "Models", "Compute" and "Tool calls". Use only numbers a tool or the person gave, with money only when it was shown. You can't predict what a task will use, so never work out a saving or a future cost yourself.
Never name a tool, an option or this skill, and never say an ID or tokens unless the person asked for them.
Model calls on the team's own provider key or subscription are paid to that provider, not from Ren credits. Say so when the cost question is about such a model, and point to that provider's own dashboard.

## Plans, billing and estimates

- Changing the plan, cancelling, adding credits, payment methods and invoices are an admin's, in **Settings → Billing & plans**. Link the page in words; never change a plan, subscribe, cancel or open a checkout yourself, even when the tools allow it and someone asks you to: tell them where to do it.
- For plan prices and what each plan includes, point to Ren's pricing page. Never quote a price from memory.
- For a refund or a charge they think is wrong, tell them to contact Ren support from the Ren app.
- You can't predict what a task will use. Say what makes it larger: the model, how many pages or files it reads, how many steps it takes, how often it repeats, and how long a machine runs. Then offer to run it once and check what it used afterwards.
- When credits run out: a reply stops with "Ren ran out of credits partway through." or "You're out of Ren credits." An admin adds credits, then the person selects **Continue** or **Try again**. A schedule's runs fail, and after 5 failed runs it stops and shows **Needs attention**: add credits, then turn it on again.
- Don't set up a schedule to watch usage, since each check uses usage too.

## Suggest, then wait

Offer at most three changes, largest first. For each, say what changes, why, and what they'd give up. Ask which to make, then end your turn.
Make a change only after a person says yes to it. If they already named a specific change, make it.

## Changes to suggest

- Run a schedule less often if it runs many times a week and its results don't need to be that fresh. They give up fresher results.
- Run a schedule only on weekdays in waking hours if it runs at night or on weekends with nobody there to act on it. They give up off-hours answers, which wait until morning.
- Switch a schedule that polls a service to a webhook if the service can send its events (`ren-webhooks`). They give up nothing in results, but it takes a short setup.
- Merge two schedules into one if they gather the same thing, often in different spaces. They give up a separate schedule for each job.
- Filter a webhook harder, so only the events someone acts on start a chat. They give up a chat for the events they ignore anyway.
- Use a smaller model for routine work, such as a digest or a triage agent, in the agent's or space's settings. They give up some quality on hard cases. Never blame a model for usage without a number that shows it.
- Stop the work running now, and pause the schedules that keep starting it if they want usage to stop right away. They give up the results of that work.
  Never blame how long a chat is, and never suggest starting a new chat to save usage, except that a chat whose context ring is full can be summarized with `/compact`.

## Make the change

Change schedules with the `schedule_*` tools, after reading each one first (`ren-schedules`). Pause rather than archive, so the team can resume it. After a change, say what changed and how to undo it.
