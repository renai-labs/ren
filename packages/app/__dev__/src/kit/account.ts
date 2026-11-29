import { recorded, type Handlers } from "./mock/fetch.js"

/**
 * Account states every story names the same way. Spread one into `api`:
 * `api: (ctx) => ({ ...(ctx.is("member") ? account.member : {}) })`.
 */
export const account = {
  /** A member of the organization who is not an admin: admin-only settings and actions are hidden or read-only. */
  member: {
    "POST /auth/organization/has-permission": { error: null, success: false },
  },
  /** Nobody is signed in: an authed route redirects to /login. */
  signedOut: {
    "GET /auth/get-session": null,
  },
  /** Signed in, but in no organization and with no pending invitation: authed routes redirect to /organizations/new. */
  noOrganization: {
    "GET /me": async () => {
      const me = await recorded<{ user: unknown }>("GET /me")
      return { user: me.user, organization: null }
    },
    "GET /auth/organization/list-user-invitations": [],
  },
} satisfies Record<string, Handlers>
