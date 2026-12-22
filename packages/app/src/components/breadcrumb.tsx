export * as Breadcrumb from "./breadcrumb.js"

import { createContext, Fragment, use, type ComponentProps, type ReactNode } from "react"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from "@ren/ui/breadcrumb"
import { Button } from "@ren/ui/button"
import { Link } from "@tanstack/react-router"
import type { DriveSearch } from "../lib/drive-search.js"
import { EditableText } from "./editable-text.js"
import { cn } from "cn"

export function Root(props: {
  ancestors: readonly { key: string; content: ReactNode; className?: string }[]
  ancestorsFrom?: "md"
  children: ReactNode
}) {
  return (
    <Breadcrumb>
      <BreadcrumbList>
        {props.ancestors.map((item) => {
          const visibility = cn(props.ancestorsFrom === "md" && "max-md:hidden", item.className)
          return (
            <Fragment key={item.key}>
              <BreadcrumbItem className={cn("shrink-0 [&_a]:flex [&_a]:items-center [&_a]:gap-1.5", visibility)}>
                {item.content}
              </BreadcrumbItem>
              <BreadcrumbSeparator className={visibility} />
            </Fragment>
          )
        })}
        <BreadcrumbItem aria-current="page" className="[&_h2]:text-sm [&_h2]:font-normal">
          {props.children}
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}

export function Apps(props: { children: string }) {
  return <Root ancestors={[{ key: "apps", content: <Link to="/apps">Apps</Link> }]}>{props.children}</Root>
}

export function Path(props: {
  root: string
  folder: string | undefined
  last?: string | undefined
  space?: { id: string; name: string } | undefined
  link: (search: DriveSearch.Search, anchor: { className: string; children: string }) => ReactNode
}) {
  const parts = (props.folder ?? "").split("/").filter(Boolean)
  const crumb = (label: string, space?: string, folder?: string) => ({
    label,
    key: folder ?? space ?? "",
    content: props.link({ space, folder }, { className: "transition-colors hover:text-foreground", children: label }),
  })
  const trail = [
    crumb(props.root),
    ...(props.space?.id ? [crumb(props.space.name, props.space.id)] : []),
    ...parts.map((part, index) => crumb(part, props.space?.id, `${parts.slice(0, index + 1).join("/")}/`)),
  ]
  const ancestors = props.last ? trail : trail.slice(0, -1)
  if (!ancestors.length) return null
  return (
    <Root ancestors={ancestors}>
      <span className="font-medium">{props.last ?? trail.at(-1)?.label}</span>
    </Root>
  )
}

export function Action(props: { onClick: () => void; children: ReactNode }) {
  return (
    <BreadcrumbLink
      render={<Button variant="link" className="h-auto max-w-60 p-0 font-normal text-inherit hover:no-underline" />}
      onClick={props.onClick}
    >
      <span className="truncate">{props.children}</span>
    </BreadcrumbLink>
  )
}

export function Editable(props: Omit<ComponentProps<typeof EditableText>, "showIcon" | "className">) {
  return <EditableText {...props} showIcon={false} className="max-md:max-w-full max-md:[&_button]:block" />
}

export const Prefix = createContext<ReactNode>(null)

export function Bar(props: { children: ReactNode; className?: string | undefined }) {
  return (
    <header data-slot="page-bar" className={props.className}>
      {props.children}
      {use(Prefix)}
    </header>
  )
}

export function Header(props: { children: ReactNode; className?: string }) {
  return (
    <Bar className={cn("mx-8 flex min-h-12 shrink-0 items-center gap-1 pt-2 max-md:pl-6", props.className)}>
      {props.children}
    </Bar>
  )
}
