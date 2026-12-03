import createOrganization from "../dialogs/create-organization-dialog.story.js"
import { account } from "../../kit/account.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Create organization page",
  section: "Auth and onboarding",
  description:
    "CreateOrganizationPage is the onboarding route for a signed-in account without an organization. Its form is the same one used by the account menu.",
  source: [
    "packages/app/src/features/organization/create-organization-page.tsx",
    "packages/app/src/routes/_authed/organizations/new.tsx",
  ],
  route: () => "/organizations/new",
  controls: { state: createOrganization.controls!.state!, name: control.text("Name", "Northwind Robotics") },
  api: (ctx) => ({ ...(ctx.is("state", "created") ? {} : account.noOrganization), ...createOrganization.api?.(ctx) }),
  play: createOrganization.play!,
})
