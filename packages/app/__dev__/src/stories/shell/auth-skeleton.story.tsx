import { AuthSkeleton } from "../../../../src/components/auth-skeleton.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Auth skeleton",
  section: "Auth and onboarding",
  description:
    "The loading placeholder of a signed-out page (AuthSkeleton): the AuthLayout frame with the page's title and greyed fields while the route loads (reset password, verify email, invitation, consent).",
  source: ["packages/app/src/components/auth-skeleton.tsx"],
  dropped: "Data and Account: it is the loading state itself.",
  overlay: true,
  width: 1024,
  height: 760,
  controls: {
    fields: control.quantity("Fields", 1, [0, 1, 2, 3]),
    title: control.text("Title", "Reset your password"),
    description: control.text("Description", ""),
    action: control.text("Button", "Continue"),
  },
  presets: [
    { label: "Set a new password", values: { fields: 2, title: "Choose a new password", action: "Save password" } },
    { label: "Long title", values: { title: text.sentences, description: text.typical } },
    { label: "Right-to-left", values: { title: shape.rtl } },
    {
      label: "Long button label",
      values: { action: text.sentences },
      note: "The full-width button does not wrap: a long label runs past the 320px column and the page scrolls sideways.",
    },
  ],
  render: (ctx) => (
    <AuthSkeleton
      title={ctx.text("title")}
      description={ctx.text("description") || undefined}
      fields={["Email", "Password", "Confirm password"].slice(0, ctx.number("fields"))}
      action={ctx.text("action")}
    />
  ),
})
