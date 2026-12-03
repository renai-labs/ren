import { account } from "../../kit/account.js"
import { fail, pending } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { rejected } from "./auth-flow.js"

const org = { id: "org_01M8A7MYPCES7RAD7Z00PF2VBV", name: "Example", logo: null }
const space = { id: "spc_01M8BC4QA84ZWS2AFJ95WW89GK", name: "Engineering", slug: "engineering" }
const token = "01M8A7MYPNFBJFSVFP6BQCXJH8"
const session = control.account(["signed-in", "signed-out"])
const previewError = () => fail("UnavailableError", "Could not load the invitation.")

export const emailInvitation = story({
  title: "Email invitation",
  section: "Auth and onboarding",
  source: [
    "packages/app/src/features/invitation/accept-invitation-page.tsx",
    "packages/app/src/routes/invites/accept.tsx",
  ],
  description:
    "AcceptInvitationPage renders the invitation preview, checks its recipient and opens the selected workspace.",
  route: (ctx) =>
    ctx.is("state", "missing-id")
      ? "/invites/accept"
      : `/invites/accept?id=inv_${token}${ctx.is("state", "mismatch", "accept-failed", "workspace-failed") ? "&join=true" : ""}`,
  controls: {
    state: control.state([
      "invited",
      "loading",
      "missing-id",
      "failed",
      "expired",
      "accepted",
      "unavailable",
      "invalid",
      "missing-organization",
      "accepting",
      "mismatch",
      "accept-failed",
      "workspace-failed",
      "declining",
      "decline-failed",
    ]),
    account: session,
    organization: control.text("Organization", org.name),
    inviter: control.text("Invited by", "Priya Raman"),
  },
  api: (ctx) => ({
    ...(ctx.is("account", "signed-out") ? account.signedOut : {}),
    "GET /invitations/:id/preview": ctx.is("state", "loading")
      ? pending
      : ctx.is("state", "failed")
        ? previewError
        : {
            state: ctx.is("state", "expired", "accepted", "unavailable", "invalid") ? ctx.get("state") : "pending",
            organization: ctx.is("state", "missing-organization") ? null : { ...org, name: ctx.text("organization") },
            inviter: ctx.text("inviter") ? { name: ctx.text("inviter"), email: "priya@example.com" } : null,
          },
    "POST /auth/organization/accept-invitation": ctx.is("state", "accepting")
      ? pending
      : ctx.is("state", "mismatch")
        ? rejected("YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION", 403)
        : ctx.is("state", "workspace-failed")
          ? {}
          : rejected("UNAVAILABLE", 503),
    "POST /auth/organization/set-active": rejected("UNAVAILABLE", 503),
    "POST /auth/organization/reject-invitation": ctx.is("state", "declining") ? pending : rejected("UNAVAILABLE", 503),
  }),
  play: async (ctx, play) => {
    if (!ctx.is("account", "signed-in")) return
    if (ctx.is("state", "accepting")) await play.click("text=Continue to join")
    if (ctx.is("state", "declining", "decline-failed")) await play.click("text=No thanks, continue to Ren")
  },
})

export const spaceLink = story({
  title: "Join a space by link",
  section: "Auth and onboarding",
  description: "JoinLinkPage handles membership, organization mismatch, invalid links and joining an available space.",
  source: ["packages/app/src/features/invitation/join-link-page.tsx", "packages/app/src/routes/join.$token.tsx"],
  route: () => `/join/${token}`,
  controls: {
    state: control.state(["joinable", "loading", "failed", "outside", "invalid", "member", "joining", "join-failed"]),
    account: session,
    space: control.text("Space", space.name),
  },
  api: (ctx) => ({
    ...(ctx.is("account", "signed-out") ? account.signedOut : {}),
    "GET /join-links/:token/preview": ctx.is("state", "loading")
      ? pending
      : ctx.is("state", "failed")
        ? previewError
        : {
            state: ctx.is("state", "member", "outside", "invalid") ? ctx.get("state") : "joinable",
            organization: ctx.is("state", "invalid") ? null : org,
            space: ctx.is("state", "outside", "invalid") ? null : { ...space, name: ctx.text("space") },
          },
    "POST /join-links/:token/accept": ctx.is("state", "joining") ? pending : previewError,
  }),
  play: async (ctx, play) => {
    if (ctx.is("account", "signed-in") && ctx.is("state", "joining", "join-failed")) await play.click("text=Join")
  },
})

export const organizationLink = story({
  title: "Join an organization by link",
  section: "Auth and onboarding",
  description:
    "OrganizationJoinPage previews the spaces on a shared invitation and offers sign-up or join according to the viewer's session.",
  source: [
    "packages/app/src/features/invitation/organization-join-page.tsx",
    "packages/app/src/routes/join.$token.tsx",
  ],
  route: () => `/join/oil_${token}`,
  controls: {
    state: control.state([
      "invited",
      "loading",
      "failed",
      "expired",
      "revoked",
      "invalid",
      "joining",
      "join-failed",
      "workspace-failed",
    ]),
    account: session,
    organization: control.text("Organization", org.name),
    inviter: control.text("Invited by", "Priya Raman"),
    spaces: control.quantity("Included spaces", 2, [0, 1, 2, 10]),
  },
  api: (ctx) => ({
    ...(ctx.is("account", "signed-out") ? account.signedOut : {}),
    "GET /organization-join-links/:token/preview": ctx.is("state", "loading")
      ? pending
      : ctx.is("state", "failed")
        ? previewError
        : {
            state: ctx.is("state", "expired", "revoked", "invalid") ? ctx.get("state") : "pending",
            organization: ctx.is("state", "invalid") ? null : { ...org, name: ctx.text("organization") },
            inviter: ctx.text("inviter") ? { name: ctx.text("inviter") } : null,
            spaces: Array.from({ length: ctx.number("spaces") }, (_, i) => ({
              id: space.id.slice(0, -3) + String(i).padStart(3, "0"),
              name: ["Engineering", "Design", "Customer support", "Planning"][i % 4] + (i >= 4 ? ` ${i + 1}` : ""),
            })),
          },
    "POST /organization-join-links/:token/accept": ctx.is("state", "joining")
      ? pending
      : ctx.is("state", "workspace-failed")
        ? { organizationId: org.id, spaceId: space.id, slug: space.slug }
        : previewError,
    "POST /auth/organization/set-active": rejected("UNAVAILABLE", 503),
    "POST /auth/join-link/remember": { success: true },
  }),
  play: async (ctx, play) => {
    if (ctx.is("account", "signed-in") && ctx.is("state", "joining", "join-failed", "workspace-failed"))
      await play.click(`text=Join ${ctx.text("organization")}`)
  },
})
