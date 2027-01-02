import {
  CHANGELOG_URL,
  DEVELOPER_DOCS_URL,
  DISCORD_URL,
  DOCS_URL,
  GITHUB_ORG_URL,
  GITHUB_URL,
} from "../../lib/links.js"
import { GithubIcon } from "../ui/github-icon.js"
import { CODERABBIT } from "../vs/coderabbit-data.js"
import { GREPTILE } from "../vs/greptile-data.js"
import { GROK_BOT } from "../vs/grok-bot-data.js"
import { MACROSCOPE } from "../vs/macroscope-data.js"
import { VIKTOR } from "../vs/viktor-data.js"
import { SiteLink, type SiteLinkItem } from "./site-link.js"

const columns = (useCases: SiteLinkItem[]): { heading: string; links: SiteLinkItem[] }[] => [
  {
    heading: "Features",
    links: [
      { label: "Agent factory", href: "/docs/factory/" },
      { label: "Tasks", href: "/docs/tasks/" },
      { label: "Automations", href: "/docs/automations/" },
      { label: "Apps", href: "/docs/apps/" },
      { label: "Artifacts", href: "/docs/artifacts/" },
    ],
  },
  { heading: "Use cases", links: useCases },
  {
    heading: "Compare",
    links: [CODERABBIT, GREPTILE, GROK_BOT, MACROSCOPE, VIKTOR].map((page) => ({
      label: `Ren vs ${page.name}`,
      href: `/vs/${page.slug}/`,
    })),
  },
  {
    heading: "Resources",
    links: [
      { label: "Docs", href: DOCS_URL },
      { label: "Templates", href: "/templates/" },
      { label: "Pricing", href: "/pricing/" },
      { label: "Changelog", href: CHANGELOG_URL, external: true },
      { label: "Community", href: DISCORD_URL, external: true },
    ],
  },
  {
    heading: "Developers",
    links: [
      { label: "Developer docs", href: DEVELOPER_DOCS_URL },
      { label: "API", href: "/docs/developers/api/" },
      { label: "MCP server", href: "/docs/developers/mcp/" },
      { label: "CLI", href: "/docs/developers/cli/" },
      { label: "GitHub", href: GITHUB_ORG_URL, external: true },
    ],
  },
  {
    heading: "Company",
    links: [
      { label: "About", href: "/why/" },
      { label: "Blog", href: "/blog/" },
      { label: "Support", href: "/support/" },
      { label: "Contact", href: "/contact/" },
      { label: "Terms of service", href: "/terms/" },
      { label: "Privacy policy", href: "/privacy/" },
    ],
  },
]

const SOCIAL_LINKS = [
  { label: "GitHub", href: GITHUB_URL, icon: <GithubIcon /> },
  {
    label: "X",
    href: "https://x.com/renaibuild",
    icon: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="size-4">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    ),
  },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/company/ren-ai-build",
    icon: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="size-4">
        <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
      </svg>
    ),
  },
]

const YEAR = new Date().getFullYear()

export function Footer(props: { useCases: SiteLinkItem[] }) {
  return (
    <footer className="l-wrap w-full l-root">
      <div className="grid grid-cols-2 gap-x-6 gap-y-10 pt-16 md:grid-cols-3 lg:grid-cols-6 lg:pt-24">
        {columns(props.useCases).map((column) => (
          <div key={column.heading}>
            <h3 className="mb-[23px] l-small font-normal text-l-muted">{column.heading}</h3>
            <ul className="flex flex-col gap-[9px]">
              {column.links.map((link) => (
                <li key={link.label} className="l-small text-l-fg">
                  <SiteLink
                    link={link}
                    className="inline-flex items-center gap-1 transition-colors-quick hover:text-l-muted"
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="mt-16 flex items-center justify-between pt-7 pb-12 lg:mt-24 lg:pb-16">
        <span className="l-small text-l-muted">&copy; {YEAR} Ren</span>
        <div className="flex items-center gap-3.5 text-l-muted">
          <button
            type="button"
            hidden
            data-theme-toggle
            aria-label="Switch theme"
            className="transition-[color,scale] duration-150 ease-(--l-ease-out) hover:text-l-fg active:scale-95"
          >
            <svg
              viewBox="0 0 16 16"
              className="size-4 transition-[rotate] duration-300 ease-(--l-ease-in-out) [[data-theme=light]_&]:rotate-180"
              aria-hidden
            >
              <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M8 1.75a6.25 6.25 0 0 1 0 12.5z" fill="currentColor" />
            </svg>
          </button>
          {SOCIAL_LINKS.map((social) => (
            <a
              key={social.label}
              href={social.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={social.label}
              className="transition-colors-quick hover:text-l-fg"
            >
              {social.icon}
            </a>
          ))}
        </div>
      </div>
    </footer>
  )
}
