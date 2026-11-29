import type { PullRequestState } from "@ren/client"
import { ChannelMark } from "../../../../src/components/channel-mark.js"
import {
  AgentIcon,
  ChatIcon,
  mentionIcons,
  RepositoryIcon,
  SkillIcon,
  TaskIcon,
} from "../../../../src/components/mention-icon.js"
import { ProviderMark } from "../../../../src/components/provider-mark.js"
import { PullRequestIcon, pullRequestStateLabel } from "../../../../src/components/pull-request-icon.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Channel mark",
  section: "Data display",
  description:
    "The GitHub, Slack or Linear mark (ChannelMark) on the channels page, a provider page, the mappings table and a chat's channel origin. The provider comes from the channel data.",
  source: ["packages/app/src/components/channel-mark.tsx"],
  dropped: "Data, Account, Content and Quantity: a mark of a known provider, no text, no data of its own.",
  controls: {
    provider: control.select("Provider", ["github", "slack", "linear"], "github"),
    size: control.select(
      "Size",
      [
        { value: "size-4 text-muted-foreground", label: "16px muted (mappings table)" },
        { value: "size-4", label: "16px (chat origin)" },
        { value: "size-6", label: "24px (channels page)" },
        { value: "size-8", label: "32px (provider page header)" },
      ],
      "size-6",
    ),
  },
  render: (ctx) => <ChannelMark provider={ctx.get<"github" | "slack" | "linear">("provider")} className={ctx.get("size")} />,
})

export const Provider = story({
  title: "Model provider mark",
  section: "Data display",
  description:
    "The Anthropic or OpenAI logo (ProviderMark) before a model name in the agent's model select and on the providers page. The vendor comes from the model id; any other vendor draws nothing.",
  source: ["packages/app/src/components/provider-mark.tsx"],
  dropped: "Data and Account: the caller passes the vendor. Quantity: one mark.",
  controls: {
    provider: control.select(
      "Vendor",
      [
        { value: "Anthropic", label: "Anthropic" },
        { value: "OpenAI", label: "OpenAI" },
        { value: "Google", label: "Another vendor (no mark)" },
      ],
      "Anthropic",
    ),
    model: control.text("Model name", "Claude Sonnet 4.5"),
  },
  presets: [
    { label: "No mark: name starts flush", values: { provider: "Google", model: "Gemini 2.5 Pro" } },
    { label: "Long model name, narrow", values: { model: text.identifier }, width: 200 },
  ],
  width: 280,
  render: (ctx) => (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <ProviderMark provider={ctx.get("provider")} />
      <span className="truncate">{ctx.text("model")}</span>
    </span>
  ),
})

export const PullRequest = story({
  title: "Pull request icon",
  section: "Data display",
  description:
    "The state glyph of a linked pull request (PullRequestIcon) in a task's links and chat link chips: open, draft, merged, closed, or plain when the state is not known yet. The state comes from the link's GitHub data.",
  source: ["packages/app/src/components/pull-request-icon.tsx"],
  dropped: "Data and Account: the caller passes the state. Quantity: one icon.",
  controls: {
    state: control.select(
      "State",
      [
        { value: "open", label: "Open" },
        { value: "draft", label: "Draft" },
        { value: "merged", label: "Merged" },
        { value: "closed", label: "Closed" },
        { value: "unknown", label: "Not known (no state yet)" },
      ],
      "open",
    ),
    title: control.text("Title", "Retry webhook deliveries that fail with a 5xx"),
  },
  presets: [
    { label: "Long title, narrow", values: { title: text.sentences }, width: 260 },
    { label: "Right-to-left", values: { title: shape.rtl, state: "merged" } },
  ],
  render: (ctx) => {
    const state = ctx.is("state", "unknown") ? null : ctx.get<PullRequestState>("state")
    return (
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <PullRequestIcon state={state} className="size-4 shrink-0" />
        <span className="truncate">{ctx.text("title")}</span>
        {state ? <span className="shrink-0 text-xs text-muted-foreground">{pullRequestStateLabel(state)}</span> : null}
      </span>
    )
  },
})

const kinds = ["task", "chat", "agent", "ren-agent", "repository", "skill", "file", "app"] as const

const named = { TaskIcon, ChatIcon, AgentIcon, RepositoryIcon, SkillIcon }

export const Mention = story({
  title: "Mention icons",
  section: "Chat kit",
  description:
    "One glyph per kind of mention (TaskIcon, ChatIcon, AgentIcon, RepositoryIcon, SkillIcon, through mentionIcons), shared by the mention menu, the composer's chips and the sent message, so a task looks like a task everywhere.",
  source: ["packages/app/src/components/mention-icon.tsx"],
  dropped:
    "Data and Account: constants. File and app mentions have no entry in mentionIcons: their callers draw a file icon or the app's own icon.",
  controls: {
    kind: control.select("Kind", kinds, "task"),
    label: control.text("Label", "Retry webhook deliveries"),
    all: control.boolean("Show every named icon", false),
  },
  render: (ctx) =>
    ctx.on("all") ? (
      <span className="flex items-center gap-4 text-sm [&_svg]:size-4">
        {Object.entries(named).map((entry) => {
          const Glyph = entry[1]
          return (
            <span key={entry[0]} className="flex items-center gap-1.5">
              <Glyph />
              {entry[0]}
            </span>
          )
        })}
      </span>
    ) : (
      <span className="flex min-w-0 items-center gap-1.5 text-sm [&_svg]:size-4 [&_svg]:shrink-0">
        {mentionIcons[ctx.get<(typeof kinds)[number]>("kind")] ?? (
          <span className="text-xs text-muted-foreground">(no icon)</span>
        )}
        <span className="truncate">{ctx.text("label")}</span>
      </span>
    ),
})
