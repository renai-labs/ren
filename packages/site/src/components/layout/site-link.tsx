import type { ComponentProps } from "react"
import { ArrowUpRightIcon } from "../ui/icons.js"

export interface SiteLinkItem {
  label: string
  href: string
  external?: boolean
}

export function SiteLink({
  link,
  ...props
}: { link: SiteLinkItem } & Omit<ComponentProps<"a">, "children" | "href" | "rel" | "target">) {
  return (
    <a
      {...props}
      href={link.href}
      target={link.external ? "_blank" : undefined}
      rel={link.external ? "noopener noreferrer" : undefined}
    >
      {link.label}
      {link.external ? <ArrowUpRightIcon /> : null}
    </a>
  )
}
