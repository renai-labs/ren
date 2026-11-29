import { IconRefresh } from "@tabler/icons-react"
import { Link } from "@ren/ui/link"
import { Marker, MarkerContent, MarkerIcon } from "@ren/ui/marker"
import { SlackMark } from "../../../../src/icons/brands.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const variants = [
  { value: "separator", label: "Separator (model switched, interrupted, compaction)" },
  { value: "default", label: "Default (a notice line)" },
  { value: "border", label: "Border (underlined)" },
] as const

export default story({
  title: "Marker",
  section: "Chat kit",
  description:
    "A one-line note between messages in a chat: “Interrupted”, the model a chat switched to, “Session compaction queued”, notices, and where a channel message came from (“Sent from Slack by … · Open on Slack”). The text comes from the transcript (model names, channel, sender, place).",
  source: ["packages/ui/src/components/marker.tsx"],
  dropped:
    "Data and Account: the transcript passes the text. markerVariants (the same recipe for another element) has no caller. Border: no caller uses it today.",
  width: 640,
  controls: {
    variant: control.select("Variant", variants, "separator"),
    icon: control.select(
      "Icon (MarkerIcon)",
      [
        { value: "none", label: "None" },
        { value: "channel", label: "Channel mark (Slack)" },
        { value: "glyph", label: "Glyph" },
      ],
      "none",
    ),
    align: control.select(
      "Align",
      [
        { value: "start", label: "Start" },
        { value: "end", label: "End, small (channel origin under a message)" },
      ],
      "start",
    ),
    link: control.boolean("Link at the end", false),
    content: control.text("Text", "Claude Sonnet 4.5 · High"),
  },
  presets: [
    { label: "Interrupted", values: { content: "Interrupted" } },
    {
      label: "Channel origin",
      values: {
        variant: "default",
        icon: "channel",
        align: "end",
        link: true,
        content: "Sent from Slack by Priya Raman (@priya) in #eng-alerts",
      },
    },
    {
      label: "Notice",
      values: { variant: "default", icon: "glyph", content: "Retrying in 4s · Rate limited by the provider" },
    },
    {
      label: "Long separator",
      values: { content: text.sentences },
      note: "A label longer than the line wraps, centred, and the rules on either side shrink to nothing.",
    },
    { label: "Unbreakable", values: { variant: "default", content: text.identifier }, width: 320 },
    {
      label: "Long model id, narrow",
      values: { content: "openrouter/anthropic/claude-sonnet-4.5-20250929:thinking" },
      width: 320,
    },
    { label: "Right-to-left", values: { content: shape.mixed } },
  ],
  render: (ctx) => {
    const variant = ctx.get<(typeof variants)[number]["value"]>("variant")
    return (
      <Marker variant={variant} className={ctx.is("align", "end") ? "justify-end text-xs" : undefined}>
        {ctx.is("icon", "channel") ? (
          <MarkerIcon>
            <SlackMark className="size-4" />
          </MarkerIcon>
        ) : null}
        {ctx.is("icon", "glyph") ? (
          <MarkerIcon>
            <IconRefresh />
          </MarkerIcon>
        ) : null}
        <MarkerContent>
          {ctx.text("content")}
          {ctx.on("link") ? (
            <>
              {" · "}
              <Link href="#thread" external appearance="plain" onClick={(event) => event.preventDefault()}>
                Open on Slack
              </Link>
            </>
          ) : null}
        </MarkerContent>
      </Marker>
    )
  },
})
