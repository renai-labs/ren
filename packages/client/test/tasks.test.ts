import { describe, expect, test } from "bun:test"
import type { TaskInfo } from "../src/index.js"
import { Tasks } from "../src/react/index.js"

const task = (id: string, dueAt: string | null, createdAt: string): TaskInfo => ({
  id,
  organizationId: "org_1",
  spaceId: "spc_1",
  parentId: null,
  parent: null,
  subtasks: null,
  number: 1,
  identifier: id,
  title: id,
  description: null,
  status: "todo",
  priority: null,
  humanReview: false,
  humanReviewReason: null,
  dueAt,
  agentId: null,
  ownerId: null,
  session: null,
  labels: [],
  links: [],
  createdBy: { userId: null, agentId: null, sessionId: null },
  canUpdate: true,
  createdAt,
  updatedAt: createdAt,
  archivedAt: null,
})

const tasks = [
  task("none-old", null, "2026-01-01T00:00:00Z"),
  task("late", "2026-03-02T00:00:00Z", "2026-01-01T00:00:00Z"),
  task("none-new", null, "2026-01-03T00:00:00Z"),
  task("soon-old", "2026-03-01T00:00:00Z", "2026-01-01T00:00:00Z"),
  task("soon-new", "2026-03-01T00:00:00Z", "2026-01-02T00:00:00Z"),
]

const ids = (direction: string) => tasks.toSorted(Tasks.order({ orderBy: "due", direction })).map((item) => item.id)

describe("Tasks.order by due date", () => {
  test("ascending puts the soonest first and tasks without a due date last", () => {
    expect(ids("asc")).toEqual(["soon-new", "soon-old", "late", "none-new", "none-old"])
  })

  test("descending puts the latest first and keeps tasks without a due date last", () => {
    expect(ids("desc")).toEqual(["late", "soon-new", "soon-old", "none-new", "none-old"])
  })
})
