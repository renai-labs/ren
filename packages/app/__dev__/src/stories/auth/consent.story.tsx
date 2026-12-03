import { pending, recorded } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { rejected } from "./auth-flow.js"

export default story({
  title: "Application consent",
  section: "Auth and onboarding",
  description:
    "ConsentPage displays an OAuth application's identity, selects the organization and submits Allow or Deny.",
  source: ["packages/app/src/features/auth/consent-page.tsx", "packages/app/src/routes/consent.tsx"],
  route: (ctx) => (ctx.is("client", "missing-id") ? "/consent" : "/consent?client_id=review-assistant"),
  controls: {
    state: control.state(["ready", "choose-organization", "allowing", "denying", "answer-failed"]),
    client: control.data(["loaded", "loading", "missing-id", "id-only", "failed"]),
    signedIn: control.boolean("Signed in", true),
    organizations: control.quantity("Organizations", 2, [0, 1, 2, 8]),
    name: control.text("Application name", "Review Assistant"),
  },
  api: (ctx) => ({
    "GET /auth/get-session": !ctx.on("signedIn")
      ? null
      : async () => {
          const user = await recorded<{ user: object; session: Record<string, unknown> }>("GET /auth/get-session")
          return { ...user, session: { ...user.session, activeOrganizationId: null } }
        },
    "GET /auth/organization/list": Array.from({ length: ctx.number("organizations") }, (_, i) => ({
      id: `org_${i}`,
      name: ["Example", "Northwind Research", "Design Systems"][i % 3] + (i >= 3 ? ` ${i + 1}` : ""),
    })),
    "GET /auth/oauth2/public-client": ctx.is("client", "loading")
      ? pending
      : ctx.is("client", "failed")
        ? rejected("UNAVAILABLE", 503)
        : { client_id: "review-assistant", ...(ctx.is("client", "id-only") ? {} : { client_name: ctx.text("name") }) },
    "POST /auth/oauth2/consent": ctx.is("state", "allowing", "denying") ? pending : rejected("UNAVAILABLE", 503),
  }),
  play: async (ctx, play) => {
    if (!ctx.on("signedIn")) return
    if (ctx.is("state", "choose-organization") && ctx.number("organizations") > 1)
      await play.click('[data-slot="select-trigger"]')
    if (ctx.is("state", "allowing", "answer-failed") && ctx.number("organizations") > 0) await play.click("text=Allow")
    if (ctx.is("state", "denying")) await play.click("text=Deny")
  },
})
