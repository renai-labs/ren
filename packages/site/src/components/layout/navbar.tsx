import { IconMenu2, IconX } from "@tabler/icons-react"
import { useState } from "react"
import { demoHref, OPEN_APP_URL, signupHref } from "../../lib/links.js"
import { cn } from "../../lib/utils.js"
import { ChevronRightIcon } from "../ui/icons.js"

const LINKS = [
  { label: "Product", href: "/#product", current: (path: string) => path === "/" },
  { label: "Resources", href: "/docs/developers/", current: () => false },
  { label: "Docs", href: "/docs/", current: () => false },
  { label: "Pricing", href: "/pricing/", current: (path: string) => path.startsWith("/pricing") },
]

const ICON_SWAP = "col-start-1 row-start-1 size-5 transition-[opacity,scale,filter] duration-200 ease-(--l-ease-out)"

export function Navbar(props: { path: string }) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)

  return (
    <header className={cn("sticky top-0 z-(--layer-header) l-root", isMenuOpen ? "bg-l-bg" : null)}>
      <div aria-hidden className="l-header-fade" />
      <div className="relative l-wrap flex h-(--header-height) items-center justify-between">
        <a href="/" className="flex shrink-0 items-center gap-2.5 text-l-fg">
          <img src="/ren_logo_dark.svg" alt="" width={24} height={24} className="size-6" />
          <span className="text-xl leading-none font-semibold tracking-[-0.02em]">Ren</span>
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

        <div className="hidden items-center gap-3 lg:flex">
          <a href={OPEN_APP_URL} className="mr-3 l-label text-l-fg transition-opacity hover:opacity-80">
            Log in
          </a>
          <a href={demoHref("navbar")} className="l-btn l-btn-soft max-xl:hidden">
            Book a demo
          </a>
          <a href={signupHref("navbar")} className="l-btn l-btn-solid">
            Get started
            <ChevronRightIcon />
          </a>
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          <a href={signupHref("navbar-mobile")} className="l-btn l-btn-solid">
            Get started
            <ChevronRightIcon />
          </a>
          <button
            type="button"
            className="grid size-9 place-items-center text-l-muted transition-colors-quick hover:text-l-fg"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="Toggle menu"
            aria-expanded={isMenuOpen}
          >
            <IconMenu2 className={cn(ICON_SWAP, isMenuOpen ? "scale-50 opacity-0 blur-[2px]" : null)} />
            <IconX className={cn(ICON_SWAP, isMenuOpen ? null : "scale-50 opacity-0 blur-[2px]")} />
          </button>
        </div>
      </div>

      {isMenuOpen ? (
        <nav className="border-t border-l-line transition-[opacity,translate] duration-200 ease-(--l-ease-out) lg:hidden starting:-translate-y-1 starting:opacity-0">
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
            <a href={demoHref("navbar-mobile")} className="py-3 l-body text-l-fg">
              Book a demo
            </a>
            <a href={OPEN_APP_URL} className="py-3 l-body text-l-fg">
              Log in
            </a>
          </div>
        </nav>
      ) : null}
    </header>
  )
}
