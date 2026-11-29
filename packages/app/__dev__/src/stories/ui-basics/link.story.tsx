import { Link, linkVariants } from "@ren/ui/link"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const appearances = [
  { value: "inline", label: "Inline (default: underlined)" },
  { value: "quiet", label: "Quiet (muted, underline on hover)" },
  { value: "content", label: "Content (links in markdown and chat)" },
  { value: "plain", label: "Plain (no style: legal links, downloads)" },
] as const

export default story({
  title: "Link",
  section: "Primitives",
  description:
    "A text link: links in chat and markdown (content), the Terms and Privacy links on the auth pages and a channel's thread link (plain), links in guides (inline). The label and the address come from the message or the caller.",
  source: ["packages/ui/src/components/link.tsx"],
  dropped:
    "Data and Account (no data). linkVariants is the same recipe on another element; the “Recipe on a span” option shows it. Visited: no style for it.",
  width: 480,
  controls: {
    appearance: control.select("Appearance", appearances, "content"),
    external: control.boolean("External (opens a new tab)", true),
    element: control.select(
      "Element",
      [
        { value: "link", label: "Link" },
        { value: "recipe", label: "Recipe on a span (linkVariants)" },
      ],
      "link",
    ),
    label: control.text("Label", "pull request #663"),
  },
  presets: [
    { label: "Legal", values: { appearance: "plain", label: "Terms of Service" } },
    { label: "Guide", values: { appearance: "inline", label: "OpenAI's account page", external: true } },
    {
      label: "Bare URL",
      values: { label: text.url },
      width: 320,
      note: "Link itself does not break a URL: it splits only at hyphens and runs past the column. The markdown link adds break-all for URL labels itself.",
    },
    { label: "Long label", values: { label: text.sentences } },
    { label: "Right-to-left", values: { label: shape.rtl } },
  ],
  render: (ctx) => {
    const appearance = ctx.get<(typeof appearances)[number]["value"]>("appearance")
    const link = ctx.is("element", "recipe") ? (
      <span className={linkVariants({ appearance })}>{ctx.text("label")}</span>
    ) : (
      <Link
        appearance={appearance}
        external={ctx.on("external")}
        href="#link"
        onClick={(event) => event.preventDefault()}
      >
        {ctx.text("label")}
      </Link>
    )
    return (
      <p className="text-sm leading-relaxed text-muted-foreground">
        The fix for the reconnect loop is in {link}, which also adds a heartbeat to the socket.
      </p>
    )
  },
})
