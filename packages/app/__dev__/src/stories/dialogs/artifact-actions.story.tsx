import type { ArtifactInfo } from "@ren/client"
import { ArtifactMenu, ServingBadge, useArtifactActions } from "../../../../src/components/artifact-actions.js"
import { after, fail, offline, pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast, ids } from "./shared.js"

function artifactOf(ctx: Ctx): ArtifactInfo {
  const name = ctx.text("name")
  const serving = ctx.get("serving")
  return {
    id: "art_01M8BCZZZZZZZZZZZZZZZZZZZZ",
    spaceId: ids.growth,
    title: ctx.text("title"),
    name: name || null,
    entry: "index.html",
    url: serving === "none" ? null : `https://${name || "a8f3k2"}.ren.page`,
    pendingDeploymentId: serving === "updating" ? "adp_01M8BCZZZZZZZZZZZZZZZZZZZZ" : null,
    publishedDeploymentId: serving === "none" ? null : "adp_01M8BCYYYYYYYYYYYYYYYYYYYY",
    createdAt: "2026-11-24T10:20:00.000Z",
    updatedAt: "2026-11-27T16:05:00.000Z",
    archivedAt: null,
  } as ArtifactInfo
}

function Row(props: { artifact: ArtifactInfo }) {
  const actions = useArtifactActions()
  return (
    <div className="flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate font-medium">{props.artifact.title}</span>
      <ServingBadge artifact={props.artifact} />
      <ArtifactMenu artifact={props.artifact} actions={actions} className="flex text-muted-foreground" />
    </div>
  )
}

const menuStates = ["menu", "copy", "copyFailed", "edit", "rename", "renamed", "renaming", "renameFailed", "unchanged"]

export default story({
  title: "Artifact actions",
  section: "Drive",
  description:
    "What a published artifact's row in Drive › Artifacts offers: the ServingBadge (Updating while a deployment is pending, Not served without a link) and ArtifactMenu (Edit with Ren, Open, Copy link, Rename…, Archive), with the Rename dialog (title and the link's subdomain). useArtifactActions holds the navigation, clipboard and archive calls (PATCH /artifacts/:id, DELETE /artifacts/:id). The row around them here is a stand-in for Drive's file row.",
  source: ["packages/app/src/components/artifact-actions.tsx"],
  dropped:
    "Account: the menu checks no role. Data: the artifact comes from Drive's list. Open hands the URL to the host (a browser tab), which the workbench only records.",
  width: 560,
  controls: {
    serving: control.select(
      "Served",
      [
        { value: "served", label: "Served at its link" },
        { value: "updating", label: "Updating (deployment pending)" },
        { value: "none", label: "Not served (no link: no Open, no Copy link)" },
      ],
      "served",
    ),
    clipboard: control.feature(
      "Clipboard",
      [
        { value: "yes", label: "The host can copy" },
        { value: "no", label: "The host can't copy (no Copy link)" },
        { value: "fails", label: "Copying fails" },
      ],
      "yes",
    ),
    state: control.state([
      { value: "closed", label: "Menu closed" },
      { value: "menu", label: "Menu open" },
      { value: "copy", label: "Copy link (toast)" },
      { value: "copyFailed", label: "Copy link failed (toast)" },
      { value: "edit", label: "Edit with Ren (opens a new chat)" },
      { value: "rename", label: "Rename dialog" },
      { value: "renaming", label: "Rename: still saving" },
      { value: "renameFailed", label: "Rename: link already taken (field error)" },
      { value: "renamed", label: "Renamed (toast)" },
      { value: "unchanged", label: "Rename saved with no change (just closes)" },
      { value: "archive", label: "Archive: confirmation" },
      { value: "archiving", label: "Archive: still archiving" },
      { value: "archived", label: "Archived (toast)" },
      { value: "archiveFailed", label: "Archive failed (toast)" },
      { value: "archiveOffline", label: "Archive while offline (toast)" },
    ]),
    title: control.text("Title", "Pricing calculator"),
    name: control.text("Link name", "pricing-calculator", { help: "Empty: no name of its own yet." }),
  },
  presets: [
    { label: "Updating", values: { serving: "updating" } },
    { label: "Not served, menu", values: { serving: "none", state: "menu" } },
    { label: "Long title", values: { title: text.sentences, state: "rename" } },
    {
      label: "Long link name",
      values: { name: text.identifier.replaceAll("_", "-").toLowerCase(), state: "rename" },
    },
    { label: "Unbreakable title, narrow", values: { title: text.unbreakable }, width: 320 },
    { label: "Right-to-left title", values: { title: shape.rtl, state: "archive" } },
  ],
  platform: (ctx) =>
    ctx.is("clipboard", "no")
      ? { writeClipboardText: undefined }
      : ctx.is("clipboard", "fails") || ctx.is("state", "copyFailed")
        ? { writeClipboardText: () => Promise.reject(new Error("The browser blocked the clipboard.")) }
        : {},
  api: (ctx) => ({
    "PATCH /artifacts/:id": ctx.is("state", "renaming")
      ? pending
      : ctx.is("state", "renameFailed")
        ? () => after(300, fail("ConflictError", "That link is taken. Pick another name."))
        : () => after(300, { ...artifactOf(ctx), title: `${ctx.text("title")} v2`, url: "https://pricing.ren.page" }),
    "DELETE /artifacts/:id": ctx.is("state", "archiving")
      ? pending
      : ctx.is("state", "archiveFailed")
        ? () => after(300, fail("ForbiddenError", "Only the space's members can archive its artifacts."))
        : ctx.is("state", "archiveOffline")
          ? offline
          : () => after(300, { ...artifactOf(ctx), archivedAt: "2026-11-28T10:00:00.000Z" }),
  }),
  render: (ctx) => <Row artifact={artifactOf(ctx)} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "closed") return
    await play.click(await play.find('[aria-label$=" actions"]'))
    if (state === "menu") return
    await play.find("[role=menu]")
    await play.wait(200)
    if (state === "copy" || state === "copyFailed") {
      if (!document.querySelector("[role=menuitem]") || ctx.is("serving", "none") || ctx.is("clipboard", "no")) return
      await play.click("text=Copy link")
      return holdToast(play)
    }
    if (state === "edit") return play.click("text=Edit with Ren")
    if (menuStates.includes(state)) {
      await play.click("text=Rename…")
      const title = await play.find("#artifact-title")
      if (state === "rename") return
      if (state !== "unchanged") {
        await play.type(`${ctx.text("title")} v2`, title)
        await play.type("pricing", "#artifact-name")
      }
      const save = [...document.querySelectorAll<HTMLElement>("[role=dialog] button[type=submit]")].at(0)
      if (save) await play.click(save)
      if (state === "renamed") await holdToast(play)
      return
    }
    await play.click("text=Archive")
    if (state === "archive") return
    await play.click(await play.find("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type"))
    if (state !== "archiving") await holdToast(play)
  },
})
