import type { TaskInfo } from "@ren/client"
import type { Tasks } from "@ren/client/react"
import { Schema } from "effect"
import { Routing } from "./routing.js"

export const TaskSearch = Routing.search({
  view: Routing.text,
  filters: Schema.optional(Schema.Record(Schema.String, Schema.mutable(Schema.Array(Schema.String)))),
})

export type TaskSearch = typeof TaskSearch.Type

type TaskValues = Pick<TaskInfo, Exclude<keyof Tasks.Draft, "labels">> & Pick<Tasks.Draft, "labels">
export type SetTaskField<T = void> = <K extends keyof TaskValues>(key: K) => (value: TaskValues[K]) => T

export const viewsInput = (spaceId?: string) => ({
  type: "task" as const,
  ...(spaceId && { spaceId }),
  page: 1,
  pageSize: 100,
})
