import type { ChannelInstallInfo, ChannelMappingInfo, ChannelProvider } from "@ren/client"
import type { Ctx } from "../../kit/story.js"
const spaceId = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
export const trigger = {
  id: "mention",
  title: "Respond to mentions",
  description: "Start a chat when someone mentions Ren.",
  defaultPrompt: "Read the conversation before answering.",
}
export const install = (ctx: Ctx): ChannelInstallInfo => ({
  id: "chi_01M8A7MYPNFBJFSVFP6BQCXJH8",
  provider: ctx.get<ChannelProvider>("provider"),
  workspace: "northwind",
  name: ctx.text("name"),
  installedBy: { id: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC", name: "Maya Chen" },
  defaultSpace: null,
  canUpdate: ctx.is("access", "manager"),
  createdAt: "2026-11-25T10:00:00Z",
})
export const mapping = (ctx: Ctx, i = 0): ChannelMappingInfo => ({
  id: `chm_01M8A7MYPNFBJFSVFP6BQCX${String(i).padStart(3, "0")}`,
  installId: install(ctx).id,
  provider: ctx.get<ChannelProvider>("provider"),
  place: `place-${i}`,
  placeName:
    (ctx.is("provider", "github") ? "northwind/" : "") +
    (ctx.text("place") || "release-planning") +
    (i ? `-${i + 1}` : ""),
  space: { id: spaceId, name: "Engineering" },
  agent: null,
  fallback: false,
  fallbackUser: null,
  triggers: ctx.on("trigger") ? [{ id: trigger.id }] : [],
  createdAt: "2026-11-20T12:00:00Z",
  updatedAt: "2026-11-27T10:00:00Z",
})
