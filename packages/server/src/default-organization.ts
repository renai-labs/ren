export * as DefaultOrganization from "./default-organization.js"

import { AuthDatabase } from "@ren/db/auth-database"
import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { and, desc, eq, gt, isNull, like, or } from "drizzle-orm"
import freeEmailDomains from "free-email-domains"
import { getDomainWithoutSuffix } from "tldts"

const freemail = new Set([
  ...freeEmailDomains,
  "duckduckgo.com",
  "tutanota.com",
  "tutamail.com",
  "tuta.io",
  "hey.com",
  "privaterelay.appleid.com",
  "private.icloud.com",
])

export const provision = (database: AuthDatabase.Interface["db"], userId: string, joinToken: string) =>
  database.transaction(async (tx) => {
    const [user] = await tx.select().from(Database.Schema.user).where(eq(Database.Schema.user.id, userId)).for("update")
    if (!user) return
    // oxlint-disable-next-line ren/no-comments -- A new sign-in returns to the organization of the person's most recently used session, while they are still its member; else their oldest membership.
    const [last] = await tx
      .select({ organizationId: Database.Schema.member.organizationId })
      .from(Database.Schema.session)
      .innerJoin(
        Database.Schema.member,
        and(
          eq(Database.Schema.member.userId, Database.Schema.session.userId),
          eq(Database.Schema.member.organizationId, Database.Schema.session.activeOrganizationId),
        ),
      )
      .where(eq(Database.Schema.session.userId, user.id))
      .orderBy(desc(Database.Schema.session.updatedAt))
      .limit(1)
    if (last) return { id: last.organizationId }
    const membership = await tx.query.member.findFirst({
      columns: { organizationId: true },
      where: { userId: user.id },
      orderBy: { createdAt: "asc", id: "asc" },
    })
    if (membership) return { id: membership.organizationId }
    const invitation = await tx.query.invitation.findFirst({
      columns: { id: true },
      where: { email: Auth.normalizeEmail(user.email), status: "pending", expiresAt: { gt: new Date() } },
    })
    const [link] = await tx
      .select({ id: Database.Schema.organization_invite_link.id })
      .from(Database.Schema.organization_invite_link)
      .where(
        and(
          eq(Database.Schema.organization_invite_link.token, joinToken),
          isNull(Database.Schema.organization_invite_link.revoked_at),
          gt(Database.Schema.organization_invite_link.expires_at, new Date()),
        ),
      )
    if (invitation || link) return
    const domain = Auth.emailDomain(user.email)
    const company = freemail.has(domain)
      ? ""
      : (getDomainWithoutSuffix(domain) ?? "")
          .split(/[-.]+/)
          .filter(Boolean)
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(" ")
    const firstName = user.name.trim().split(/\s+/).at(0)
    const name = company || (firstName ? `${firstName}'s Org` : "Personal Org")
    const base = Auth.organizationSlug(name) || "organization"
    const taken = new Set(
      (
        await tx
          .select({ slug: Database.Schema.organization.slug })
          .from(Database.Schema.organization)
          .where(or(eq(Database.Schema.organization.slug, base), like(Database.Schema.organization.slug, `${base}-%`)))
      ).map((row) => row.slug),
    )
    const slug =
      [base, ...Array.from({ length: taken.size }, (_, index) => `${base}-${index + 2}`)].find(
        (candidate) => !taken.has(candidate),
      ) ?? `${base}-${taken.size + 2}`
    const id = Auth.OrganizationID.create()
    const createdAt = new Date()
    await tx.insert(Database.Schema.organization).values({ id, name, slug, createdAt })
    await tx
      .insert(Database.Schema.member)
      .values({ id: Auth.MemberID.create(), organizationId: id, userId: user.id, role: "owner", createdAt })
    return { id, name, user: { id: user.id, name: user.name, email: user.email } }
  })
