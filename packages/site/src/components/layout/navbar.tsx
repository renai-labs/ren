import { IconMenu2, IconX } from "@tabler/icons-react"
import { useState } from "react"
import { OPEN_APP_URL, signupHref } from "../../lib/links.js"
import { cn } from "../../lib/utils.js"
import { ChevronRightIcon } from "../ui/icons.js"

const LINKS = [
  { label: "Product", href: "/#product", current: (path: string) => path === "/" },
  { label: "Resources", href: "/docs/developers/", current: () => false },
  { label: "Docs", href: "/docs/", current: () => false },
  { label: "Pricing", href: "/pricing/", current: (path: string) => path.startsWith("/pricing") },
]

export function Navbar(props: { path: string }) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)

  return (
    <header className="sticky top-0 z-(--layer-header) bg-(--l-header-bg) l-root backdrop-blur-(--header-blur)">
      <div className="relative l-wrap flex h-(--header-height) items-center justify-between">
        <a href="/" className="text-2xl leading-9 font-[600] tracking-[-0.03em] text-l-fg">
          Ren
        </a>

        <nav className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-8 lg:flex">
          {LINKS.map((link) => (
            <a
              key={link.label}
              href={link.href}
              aria-current={link.current(props.path) ? "page" : undefined}
              className={cn(
                "l-body transition-colors-quick hover:text-l-fg",
                link.current(props.path) ? "text-l-fg" : "text-l-muted",
              )}
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-6 lg:flex">
          <a href={OPEN_APP_URL} className="l-label text-l-fg transition-opacity hover:opacity-80">
            Log in
          </a>
          <a href={signupHref("navbar")} className="l-btn h-10 pr-3 pl-[18px] l-btn-solid">
            Get started
            <ChevronRightIcon />
          </a>
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          <a href={signupHref("navbar-mobile")} className="l-btn h-9 pr-2.5 pl-4 l-btn-solid">
            Get started
            <ChevronRightIcon />
          </a>
          <button
            type="button"
            className="p-2 text-l-muted transition-colors-quick hover:text-l-fg"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="Toggle menu"
            aria-expanded={isMenuOpen}
          >
            {isMenuOpen ? <IconX className="size-5" /> : <IconMenu2 className="size-5" />}
          </button>
        </div>
      </div>

      {isMenuOpen ? (
        <nav className="border-t border-l-line lg:hidden">
          <div className="l-wrap flex flex-col py-3">
            {LINKS.map((link) => (
              <a
                key={link.label}
                href={link.href}
                className="py-3 l-body text-l-muted transition-colors-quick hover:text-l-fg"
                onClick={() => setIsMenuOpen(false)}
              >
                {link.label}
              </a>
            ))}
            <a href={OPEN_APP_URL} className="py-3 l-body text-l-fg">
              Log in
            </a>
          </div>
        </nav>
      ) : null}
    </header>
  )
}
