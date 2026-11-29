import { PlaceName } from "../../../../src/components/place-name.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Place name (channel)",
  section: "Data display",
  description:
    "How a channel's place is written in the channel tables and the provider page (PlaceName): a GitHub repo as owner/ in grey and the repo name, a Slack channel with #, a Linear project as is.",
  source: ["packages/app/src/components/place-name.tsx"],
  dropped: "Data and Account: the caller passes the provider and the name.",
  controls: {
    provider: control.select("Provider", ["github", "slack", "linear"], "github"),
    name: control.text("Name", "renai-labs/ren"),
  },
  presets: [
    { label: "GitHub, no owner", values: { name: "ren" } },
    { label: "Slack channel", values: { provider: "slack", name: "eng-alerts" } },
    { label: "Long repo, narrow", values: { name: `renai-labs/${text.identifier}` }, width: 240 },
    { label: "Right-to-left", values: { provider: "slack", name: shape.rtl } },
  ],
  render: (ctx) => (
    <span className="text-sm">
      Posts to <PlaceName provider={ctx.get<"github" | "slack" | "linear">("provider")} name={ctx.text("name")} />
    </span>
  ),
})
