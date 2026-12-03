import { Table, TableBody } from "@ren/ui/table"
import { Page } from "../../../../src/components/page.js"
import { useArtifactActions } from "../../../../src/components/artifact-actions.js"
import { ArtifactList, ArtifactRow, Build } from "../../../../src/features/drive/drive-artifacts.js"
import type { ArtifactInfo, SpaceInfo } from "@ren/client"
import { ArtifactThumbnail } from "../../../../src/features/drive/artifact-thumbnail.js"
import { fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { paged } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const spaceId = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const serving = control.select("Deployment", ["published", "updating", "unpublished"])
const section = "Drive"
const artifactOf = (ctx: Ctx, i: number): ArtifactInfo => ({
  id: `art_01M8BCZZZZZZZZZZZZZZZZZ${String(i).padStart(3, "0")}`,
  spaceId,
  title: i === 0 ? ctx.text("title") : ["Customer health", "Release notes", "Capacity planner"][i % 3] + ` ${i}`,
  name: `release-${i + 1}`,
  entry: "index.html",
  url: ctx.is("serving", "unpublished") ? null : `https://release-${i + 1}.example.com`,
  pendingDeploymentId: ctx.is("serving", "updating") ? "adp_01M8BCZZZZZZZZZZZZZZZZZZZZ" : null,
  publishedDeploymentId: ctx.is("serving", "unpublished") ? null : "adp_01M8BCYYYYYYYYYYYYYYYYYYYY",
  createdAt: "2026-11-20T12:00:00.000Z",
  updatedAt: "2026-11-26T13:30:00.000Z",
  archivedAt: null,
})
const controls = { serving, title: control.text("Artifact title", "Release readiness") }
const artifactApi = (ctx: Ctx) => {
  const items = Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("count") }, (_, i) => artifactOf(ctx, i))
  return {
    "GET /artifacts": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "offline")
        ? offline
        : ctx.is("data", "failed")
          ? fail("UnavailableError")
          : (req: MockRequest) => paged(req, { items, page: 1, pageSize: 100, total: items.length }, items),
    "DELETE /artifacts/:id": (req: MockRequest) => {
      if (ctx.is("state", "archiving")) return pending
      if (ctx.is("state", "archive-failed")) return fail(500)
      const index = items.findIndex((item) => item.id === req.params.id)
      return index === -1 ? artifactOf(ctx, 0) : items.splice(index, 1)[0]
    },
    "PATCH /artifacts/:id": (req: MockRequest) => {
      const item = items.find((i) => i.id === req.params.id) ?? artifactOf(ctx, 0)
      if (req.body && typeof req.body === "object" && "title" in req.body) item.title = String(req.body.title)
      return item
    },
  }
}
const pageStory = (space: boolean) =>
  story({
    title: space ? "Space artifacts" : "Organization artifacts",
    section,
    description:
      "The production artifacts table, including unpublished rows, search and build, rename and archive actions.",
    source: [
      "packages/app/src/features/drive/drive-artifacts.tsx",
      space
        ? "packages/app/src/routes/_authed/_shell/spaces/$spaceId/drive/artifacts.tsx"
        : "packages/app/src/routes/_authed/_shell/drive/artifacts.tsx",
    ],
    route: () => (space ? `/spaces/${spaceId}/drive/artifacts` : "/drive/artifacts"),
    controls: {
      ...controls,
      data: control.data(["loaded", "empty", "loading", "failed", "offline"]),
      state: control.state([
        "view",
        "no-match",
        ...(space ? [] : ["choose-space"]),
        "actions",
        "rename",
        "archive-confirmation",
        "archiving",
        "archive-failed",
        "archived",
      ]),
      count: control.quantity("Artifacts", 5, [1, 5, 40, 102]),
    },
    api: artifactApi,
    play: async (ctx, play) => {
      if (ctx.is("state", "choose-space")) {
        await play.click("text=Build with Ren")
        return
      }
      if (!ctx.is("data", "loaded") || ctx.is("state", "view")) return
      if (ctx.is("state", "no-match")) {
        await play.type("zz-no-artifact", 'input[aria-label="Search artifacts"]')
        return
      }
      if (!ctx.number("count")) return
      await play.click(`text=${ctx.text("title")} actions`)
      if (ctx.is("state", "actions")) return
      if (ctx.is("state", "rename")) {
        await play.click("text=Rename…")
        return
      }
      await play.click("text=Archive")
      if (!ctx.is("state", "archive-confirmation")) await play.click('[role="dialog"] [data-variant="destructive"]')
    },
  })
export default pageStory(false)
export const space = pageStory(true)
const surface = {
  section,
  at: "/drive/artifacts",
  source: ["packages/app/src/features/drive/drive-artifacts.tsx"],
} as const
const scope = control.select("Location", ["organization", "space"])
export const buildPicker = story({
  ...surface,
  title: "Build artifact button and space picker",
  width: 320,
  height: 400,
  controls: {
    scope,
    spaces: control.quantity("Joined spaces", 8, [0, 1, 6, 8]),
    state: control.state(["closed", "open", "search"], "open", { when: { scope: ["organization"] } }),
    query: control.text("Search spaces", "zz-no-space", { when: { state: ["search"], scope: ["organization"] } }),
  },
  api: (ctx) => ({
    "GET /spaces": async () => {
      const page = await recorded<{ items: SpaceInfo[]; page: number; pageSize: number; total: number }>(
        "GET /spaces?page=1&pageSize=100",
      )
      const items = page.items
        .slice(0, ctx.number("spaces"))
        .map((item, i) => ({
          ...item,
          membershipId: item.membershipId ?? `spm_01M8ZZZZZZZZZZZZZZZZZZZ${String(i).padStart(3, "0")}`,
        }))
      return { ...page, items, total: items.length }
    },
  }),
  render: (ctx) => <Build space={ctx.is("scope", "space") ? spaceId : undefined} />,
  play: async (ctx, play) => {
    if (ctx.is("scope", "space") || ctx.is("state", "closed")) return
    await play.click("text=Build with Ren")
    if (ctx.is("state", "search") && ctx.number("spaces") > 6)
      await play.type(ctx.text("query"), 'input[placeholder="Find a space"]')
  },
})
function PreviewRow({ ctx }: { ctx: Ctx }) {
  const actions = useArtifactActions()
  return (
    <Table layout="bleed" className="table-fixed">
      <TableBody>
        <ArtifactRow
          artifact={artifactOf(ctx, 0)}
          spaceName={ctx.is("scope", "space") ? undefined : "Engineering"}
          actions={{ ...actions, copy: ctx.is("clipboard", "unavailable") ? undefined : actions.copy }}
        />
      </TableBody>
    </Table>
  )
}
export const row = story({
  ...surface,
  title: "Drive artifact row",
  width: 920,
  controls: {
    ...controls,
    scope,
    clipboard: control.select("Clipboard", ["available", "unavailable", "failure"]),
    state: control.state(["view", "menu", "copied"]),
  },
  api: artifactApi,
  platform: (ctx) =>
    ctx.is("clipboard", "failure")
      ? {
          writeClipboardText: async () => {
            throw new Error("Clipboard access denied.")
          },
        }
      : {},
  render: (ctx) => <PreviewRow ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "menu")) await play.click('[data-file-row] button[aria-haspopup="menu"]')
    if (ctx.is("state", "copied") && !ctx.is("clipboard", "unavailable") && !ctx.is("serving", "unpublished"))
      await play.click('[data-file-row] button[aria-label^="Copy "]')
  },
})
export const list = story({
  ...surface,
  title: "Drive artifact list",
  width: 900,
  controls: {
    ...controls,
    scope,
    data: control.data(["loaded", "empty", "loading", "failed", "offline"]),
    count: control.quantity("Artifacts", 3, [0, 1, 3, 102]),
    query: control.text("Search", ""),
  },
  api: artifactApi,
  render: (ctx) => (
    <Page title="Artifacts">
      <ArtifactList space={ctx.is("scope", "space") ? spaceId : undefined} />
    </Page>
  ),
  play: async (ctx, play) => {
    if (ctx.text("query")) await play.type(ctx.text("query"), 'input[aria-label="Search artifacts"]')
  },
})
export const thumbnail = story({
  title: "Artifact thumbnail",
  section,
  source: ["packages/app/src/features/drive/artifact-thumbnail.tsx"],
  width: 120,
  controls: { ...controls, tone: control.number("Artifact seed", 1, { min: 0, max: 32 }) },
  render: (ctx) => (
    <ArtifactThumbnail artifact={artifactOf(ctx, ctx.number("tone"))} className="w-full rounded-sm border" />
  ),
})
