import { IconAlertCircle, IconInfoCircle } from "@tabler/icons-react"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button } from "@ren/ui/button"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Alert",
  section: "Primitives",
  description:
    "An inline notice inside a page, form or dialog: sign-in and form errors, a rule that changes nothing, the billing page's providers notice, markdown callouts. Its copy comes from the caller or the server's error message.",
  source: ["packages/ui/src/components/alert.tsx"],
  dropped:
    "Data and Account (it has no data; callers decide when it shows). Quantity (one notice). There is no dismiss button: no caller closes an alert.",
  width: 560,
  controls: {
    variant: control.select("Variant", ["default", "destructive"], "default"),
    icon: control.boolean("Icon", true),
    titled: control.boolean("Title", true),
    action: control.boolean("Action", false, { help: "AlertAction: a button pinned to the top-right corner." }),
    title: control.text("Title", "Already pay for Claude or ChatGPT?", { when: { titled: [true] } }),
    description: control.text(
      "Description",
      "Connect those subscriptions under Providers. Plans here add Ren credits for everything else.",
      { multiline: true },
    ),
    actionLabel: control.text("Action label", "Go to Providers", { when: { action: [true] } }),
  },
  presets: [
    {
      label: "Form error",
      values: {
        variant: "destructive",
        titled: false,
        description: "Invalid email or password.",
      },
    },
    {
      label: "Couldn’t install",
      values: {
        variant: "destructive",
        title: "Couldn’t install Ren on Slack",
        description: "The workspace admin declined the request. Ask them to approve Ren, then try again.",
      },
    },
    {
      label: "Long action label",
      values: { action: true, actionLabel: "Connect a provider subscription" },
      note: "The alert reserves 72px on the right for its action; a wider label covers the title and description. The billing page widens the reserve itself (pr-32).",
    },
    {
      label: "Everything long, narrow",
      values: { title: text.sentences, description: text.paragraph, action: true },
      width: 320,
    },
    { label: "Unbreakable", values: { title: text.unbreakable, description: text.url }, width: 320 },
    { label: "Right-to-left", values: { title: shape.rtl, description: shape.mixed } },
  ],
  render: (ctx) => {
    const destructive = ctx.is("variant", "destructive")
    return (
      <Alert variant={ctx.get<"default" | "destructive">("variant")}>
        {ctx.on("icon") ? destructive ? <IconAlertCircle /> : <IconInfoCircle /> : null}
        {ctx.on("titled") ? <AlertTitle>{ctx.text("title")}</AlertTitle> : null}
        <AlertDescription>{ctx.text("description")}</AlertDescription>
        {ctx.on("action") ? (
          <AlertAction>
            <Button variant="secondary" size="sm">
              {ctx.text("actionLabel")}
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
    )
  },
})
