---
name: ren-schedules
description: Read before you create, change, pause, run or explain a Ren schedule, or when someone asks for anything recurring, timed or "tell me when", such as a reminder, digest, monitor or watch, or asks why a schedule ran late, failed or paused.
---

# Schedules

A schedule is a saved message plus a time, created and changed with the `schedule_*` tools in the `ren` namespace. Each run sends the message as its owner: to a new chat, to this chat, or to a chosen chat. This is the full recipe behind the short Schedules section of your instructions.

## Read before you change

- List a space's schedules with `tools.ren.schedule_list({ spaceId })`; `search` matches the name or the message. Read one with `schedule_get`.
- To change a schedule, read its saved message, time and target first, and edit that text with `schedule_update` rather than rewriting it from memory.
- Pause with `schedule_pause` rather than archive, so the team can resume it with `schedule_resume`. Archive with `schedule_archive` only when someone asks to delete it or a finite watch is done.
- Run one now with `schedule_run`. Read its past runs with `schedule_run_list`.

## The saved message

Write the message as an intent, not a frozen tool recipe: describe what to do and let each run look up the tools it needs. An app's tools can change between runs.

- A new chat knows only this message, so make it stand alone: what to check, where, what counts as news, and any thresholds or names it needs.
- End it with a plain-words line that says who receives the result and where (this chat, a new chat for the team, a named Slack channel or thread, a task, or no one) and what happens when there is nothing new. Name no tools. If nobody gave a destination, it is this chat. Each run follows this line literally and posts anywhere besides its chat only when the line names that place, so keep it exact. When it names a place outside Ren, say which app it is in, such as Slack or GitHub, since a Ren chat and a Slack channel can share a name.
- When nothing new should mean silence, say so: "If nothing changed, end without a message."

## The target

- `this-chat` brings each run back to the chat you are in. It is the default when someone in a chat asks you to remind them or report back.
- `new-chat` starts a fresh chat for each run. Use it for a standing digest or job that should not crowd one chat, and mention that each run shows up as its own chat in the space's Inbox.
- `{ sessionId }` sends each run to another chat that you found with `ren-chats`.
- `agentId` picks one of the space's agents to run it; without it, the space's default settings run it.

## The time

`when` takes one of three shapes:

- A recurring cron with a time zone: `{ cron: "0 8 * * 1-5", timeZone: "Europe/Berlin" }`, and optionally `until`, the last time it may run.
- One time: `{ at: "2026-03-02T09:00:00+01:00" }`.
- A delay from now: `{ in: "30 minutes" }`. Ren stores it as one time.

`cron` is a 5-field expression, "minute hour day-of-month month day-of-week", read in `timeZone`. For example, "0 7 * * *" is every day at 7am, "0 * * * *" is hourly, "15 9 * * 1" is 9:15am every Monday, "0 9 * * 1-5" is 9am on weekdays, "0 9-17 * * 1-5" is hourly through the weekday workday, and "0,30 9-17 * * 1-5" is every half hour through the weekday workday. Runs must be at least 5 minutes apart. A space can have at most 50 active schedules.

**Time zone.** `<ren_context>` lists each person's time zone. Use the sender's; for a team, use the one memory gives. When it says "time zone unknown", ask once ("Which time zone should I use?"), set the sender's with `me_update` (or save a team's to memory with `ren-memory`), and use it. Never guess a zone from a name, a language or a server clock. Report times in that zone with a short label naming it.

Use the time the person asked for. "8am" is "0 8 * * *", "9:30" is "30 9 * * *", and "hourly" is "0 * * * *". Don't take the minute from the current time, and don't make one up. The same goes for moving a schedule to a new time.

Choose the cadence and delivery time around when the result will be valuable, especially when the team is likely to read or act on it, rather than maximizing how often it runs. Prefer natural, coarse boundaries such as a morning digest, an hourly check or a weekday reminder over constant polling. Start with the least frequent schedule that still delivers the value, and tighten it only when delay has a real cost. Every run uses usage.

Weekdays and waking hours are the DEFAULT window for a recurring schedule, not one consideration among many. Pin BOTH the day-of-week and the hour instead of leaving either as "_": weekdays are "1-5" and a daytime window runs from about 8am to about 7pm in the team's zone. Examples are "0 8 * * 1-5", "0 9-17 * * 1-5" and "0,30 9-18 * * 1-5". Bounding one field and leaving the other open is the half-measure to avoid: an hour range with day-of-week "_" still runs all weekend, and weekdays with hour "*" still fires at 3am. Roughly 10pm to 7am local is quiet hours and Saturday and Sunday are off. Use the team's real hours when you actually know them (from memory or their own words).
That default binds hardest on the vaguely worded ask. "Check daily", "every day", "keep an eye on it", "remind me" and "every half hour" are loose phrasing for "regularly", not requests for round-the-clock coverage. People say "daily" without meaning Saturday, so it does not by itself justify a weekend or overnight run. Translate the loose ask into a bounded cron: "0 8 * * 1-5" rather than "0 8 * * *", and "0,30 9-17 * * 1-5" rather than every 30 minutes around the clock.
Leave the window only for a reason you could say out loud, and name that reason in the same breath as the schedule, so an off-hours schedule is always a stated choice. Real reasons: the person was unmistakably explicit ("including weekends", "7 days a week"); the subject is genuinely time-critical (an incident, a deploy, a deadline that can pass overnight); the thing being watched only happens then (an overnight batch, a weekend launch); or the schedule concerns a person's own life rather than the office, such as a medication reminder or a daily habit, which should cover all seven days. A feed that keeps producing around the clock is NOT such a reason: what matters is when the team is there to act on it.

## Triggers instead of a clock

Prefer an event over a timer when the event the team cares about can reach Ren:

- A message in a Slack channel or thread that Ren is in, or a GitHub mention, already starts or continues a chat. Don't poll Slack or GitHub for those; connect the channel with `ren-channels`.
- Any outside service that can send a webhook can start a chat on its event. Read `ren-webhooks` and make a webhook rather than polling on a timer.
- Use a schedule for genuinely time-based work, for a service that cannot push, or to enforce a deadline even if the event never arrives.

## Watches end

Make every short-lived, finite or conditional watch ("keep an eye on X", "ping me when Y", "watch this until it merges", "for a bit") end on its own by default:

- Give a recurring watch an `until` at a sensible deadline, and put the end condition in its message: "When the deploy has finished or after Friday, report and archive this schedule."
- A one-time reminder uses `at` or `in`; it ends after its run.
- A permanent schedule is right only when the team explicitly wants an ongoing result, such as a daily digest or a weekly reminder.

## Failures and late runs

- A schedule pauses itself after its last 5 runs failed (`pausedReason: "failing"`). It also pauses when its owner leaves the space (`owner_left`) or its agent is removed (`agent_removed`). Say which, and what would fix it, before you resume it.
- If a run fails because an app it depends on rejects the sign-in (not connected, expired, revoked), check whether earlier runs hit the same failure: the run history and your own earlier messages are the record. A first failure is fine to report; once the same failure is clearly recurring, pause the schedule and say exactly what needs reconnecting, with `app_request_connect` when it is an app. Resume it once the connection is fixed.
- If someone says a schedule ran late, look at its recent runs before you change anything, and report what they show.
- A run cannot fill a password, a one-time code or any other secret: nobody is there to give it. When a schedule will need one, say in your summary that the run will stop at that step and report it.

## After saving

Wait for the save result, then give a short summary in words of what it does, when (in the team's zone, such as "weekdays at 9 Berlin time"), where the result goes, and when it ends. Use the times the tool result gives rather than working them out yourself.

## When a schedule is the right tool

- A weekday morning digest shortly before the team is likely to read it. Durable.
- A monitor of a dashboard, metric or error rate at the coarsest useful cadence, inside weekday hours unless it genuinely matters overnight, reporting only when the result is actionable. Durable when ongoing.
- A long-running job, deploy or CI run: use a webhook when the service can send one; otherwise check at a low useful cadence and end the watch at completion or its deadline. Transient.
- A recurring reminder at the natural time to act, such as Monday morning rather than overnight. Durable.
- A queue, inbox or ticket list: use a webhook or a channel when the service can push; otherwise check only as often, and inside the weekday hours, as needed to surface useful new items.
