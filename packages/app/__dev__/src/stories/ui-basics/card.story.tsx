import { IconDots } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@ren/ui/card"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Card",
  section: "Primitives",
  description:
    "A bordered box with an optional header, action, body and footer: the billing page's plan and credits cards, plan choices, provider cards. Its title and text come from the caller's data (a plan name, an amount).",
  source: ["packages/ui/src/components/card.tsx"],
  dropped:
    "Data and Account (the caller passes the content). A leading image: no caller puts one in a card.",
  width: 360,
  controls: {
    size: control.select("Size", ["default", "sm"], "default"),
    header: control.boolean("Header (CardHeader)", true),
    eyebrow: control.boolean("Description above the title", true, { when: { header: [true] } }),
    detail: control.boolean("Description below the title", true, { when: { header: [true] } }),
    action: control.boolean("Action (CardAction)", false, { when: { header: [true] } }),
    content: control.boolean("Body (CardContent)", false),
    footer: control.select("Footer (CardFooter)", ["none", "one button", "two buttons"], "two buttons"),
    title: control.text("Title", "Pro", { when: { header: [true] } }),
    description: control.text("Description", "$20 a month · renews Dec 26, 2026", { when: { header: [true] } }),
    body: control.text("Body", text.typical, { multiline: true, when: { content: [true] } }),
  },
  presets: [
    {
      label: "Credits",
      values: { title: "$12.40", description: "of $20.00 remaining", footer: "none" },
    },
    { label: "Header only", values: { footer: "none" } },
    { label: "Body only", values: { header: false, footer: "none", content: true, body: text.paragraph } },
    {
      label: "Long title with action",
      values: { title: text.sentences, action: true },
      note: "The title wraps beside the action, which stays pinned to the top right.",
    },
    {
      label: "Unbreakable title",
      values: { title: text.unbreakable, description: text.url },
      width: 320,
    },
    { label: "Right-to-left", values: { title: shape.rtl, description: shape.mixed } },
  ],
  render: (ctx) => (
    <Card size={ctx.get<"default" | "sm">("size")}>
      {ctx.on("header") ? (
        <CardHeader>
          {ctx.on("eyebrow") ? <CardDescription>Plan</CardDescription> : null}
          <CardTitle>{ctx.text("title")}</CardTitle>
          {ctx.on("detail") ? <CardDescription>{ctx.text("description")}</CardDescription> : null}
          {ctx.on("action") ? (
            <CardAction>
              <Button variant="ghost" size="icon-sm" aria-label="More">
                <IconDots />
              </Button>
            </CardAction>
          ) : null}
        </CardHeader>
      ) : null}
      {ctx.on("content") ? <CardContent>{ctx.text("body")}</CardContent> : null}
      {ctx.is("footer", "none") ? null : (
        <CardFooter className="mt-auto gap-2">
          <Button variant="secondary" size="sm">
            Change plan
          </Button>
          {ctx.is("footer", "two buttons") ? (
            <Button variant="secondary" size="sm">
              Payment method
            </Button>
          ) : null}
        </CardFooter>
      )}
    </Card>
  ),
})
