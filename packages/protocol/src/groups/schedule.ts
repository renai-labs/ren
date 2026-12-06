import { OpenApi } from "effect/http-api"
import { Schedule } from "@ren/schema/schedule"
import { ScheduleRun } from "@ren/schema/schedule-run"
import { Primitive } from "../primitive.js"

export const ScheduleGroup = Primitive.group(Schedule.definition, "sdk", [
  Primitive.list(Schedule.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List a space's schedules with their time, target, status and last run. `search` matches the name or the saved message. Read a schedule before you change it.",
    }),
  ),
  Primitive.get(Schedule.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Return one schedule with its saved message, time, target, agent, owner, status and why it paused. Read it before you change it, and edit its saved message rather than rewrite it from memory.",
    }),
  ),
  Primitive.create(Schedule.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Save a message that Ren sends on a time, even while the team is away: a cron in a time zone (optionally `until` a last time), one time (`at`) or a delay (`in`), to a new chat each run, back to this chat (`this-chat`) or to another chat. Read the ren-schedules skill first. Write the message so a fresh chat can act on it alone, ending with who gets the result and where. Default to weekdays in waking hours in the team's own time zone; never guess a zone. Runs are at least 5 minutes apart and a space has at most 50 active schedules. Each run sends the message as the person you act for, who becomes its owner.",
    }),
  ),
  Primitive.update(Schedule.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Change a schedule's name, message, time, target or agent. Read it first with schedule_get and change only what the person asked. A new message makes the person you act for its owner.",
    }),
  ),
  Primitive.archive(Schedule.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Delete a schedule for good. Prefer schedule_pause, so the team can resume it; archive only when a person asks to delete it, or when a finite watch has ended.",
    }),
  ),
  Primitive.action(Schedule.definition, "pause").annotateMerge(
    OpenApi.annotations({ description: "Pause a schedule until someone resumes it. Prefer it to archiving." }),
  ),
  Primitive.action(Schedule.definition, "resume").annotateMerge(
    OpenApi.annotations({
      description:
        "Resume a paused schedule. When it paused itself (its last 5 runs failed, its owner left the space or its agent was removed), fix the cause first and say what you fixed.",
    }),
  ),
  Primitive.action(Schedule.definition, "run").annotateMerge(
    OpenApi.annotations({
      description:
        "Run a schedule once now, outside its time: to test it, or when a person asks. It uses usage like any run.",
    }),
  ),
])

export const ScheduleRunGroup = Primitive.group(ScheduleRun.definition, "sdk", [
  Primitive.list(ScheduleRun.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List a schedule's recent runs, newest first, with their status, reason and the chat each started. Read them before you explain a late, failed or skipped run.",
    }),
  ),
])
