import { part, variantPart } from "../lib/part.js"
import * as React from "react"
import { cn } from "cn"

import { Button } from "#components/button"
import { IconCheck, IconCopy } from "@tabler/icons-react"

export const CodeBlock = variantPart<
  "div",
  { variant: "default" | "destructive" | null | undefined; size: "default" | "sm" }
>(
  "div",
  "code-block",
  { variant: "default", size: "default" },
  "group/code-block relative flex w-full min-w-0 flex-col overflow-hidden ui-surface-card bg-(--ui-raised) text-sm data-[size=sm]:text-xs data-[variant=default]:text-foreground data-[variant=destructive]:text-destructive",
)

export const CodeBlockHeader = part(
  "div",
  "code-block-header",
  "flex min-h-[32px] min-w-0 shrink-0 items-center gap-2 p-[4px_4px_0_12px] text-muted-foreground group-data-[variant=destructive]/code-block:text-destructive *:has-[>[data-slot=code-block-title]]:min-w-0",
)
export const CodeBlockTitle = part(
  "div",
  "code-block-title",
  "min-w-0 truncate font-sans ui-caption ui-weight-medium ui-leading-normal [&_svg]:pointer-events-none [&_svg]:inline-block [&_svg]:align-middle [&_svg:not([class*='size-'])]:size-3.5 *:[svg]:me-1.5",
)
export const CodeBlockActions = part(
  "div",
  "code-block-actions",
  "-my-1 ms-auto -me-1.5 flex shrink-0 items-center gap-1 [[data-slot=code-block]>&]:absolute [[data-slot=code-block]>&]:inset-e-2 [[data-slot=code-block]>&]:top-2 [[data-slot=code-block]>&]:z-10 [[data-slot=code-block]>&]:m-0 [[data-slot=code-block]>&]:opacity-0 [[data-slot=code-block]>&]:transition-opacity [[data-slot=code-block]>&]:group-focus-within/code-block:opacity-100 [[data-slot=code-block]>&]:group-hover/code-block:opacity-100 group-data-[size=sm]/code-block:[[data-slot=code-block]>&]:inset-e-1.5 group-data-[size=sm]/code-block:[[data-slot=code-block]>&]:top-1.5 [[data-slot=code-block]>&]:pointer-coarse:opacity-100 [[data-slot=code-block]>&]:*:[button]:bg-background [[data-slot=code-block]>&]:*:[button]:ring-1 [[data-slot=code-block]>&]:*:[button]:ring-foreground/10",
)

type CopyProps = React.ComponentProps<typeof Button> & {
  value: string
  writeText?: (text: string) => Promise<void>
  onCopyError?: (cause: unknown) => void
  iconClassName?: string
}

const writeClipboard = async (text: string) => navigator.clipboard.writeText(text)

export function ClipboardButton({
  value,
  onClick,
  writeText = writeClipboard,
  onCopyError,
  iconClassName,
  ...props
}: CopyProps) {
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (!copied) return
    const timeout = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timeout)
  }, [copied])

  const icon = copied ? <IconCheck /> : <IconCopy />
  return (
    <>
      <Button
        data-copied={copied || undefined}
        variant="ghost"
        size="icon-sm"
        aria-label={copied ? "Copied" : "Copy"}
        onClick={(event) => {
          onClick?.(event)
          void writeText(value).then(
            () => setCopied(true),
            (cause: unknown) => onCopyError?.(cause),
          )
        }}
        {...props}
      >
        {iconClassName ? (
          <span key={String(copied)} className={iconClassName}>
            {icon}
          </span>
        ) : (
          icon
        )}
      </Button>
      <span aria-live="polite" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </>
  )
}

export const CodeBlockCopyButton = part(ClipboardButton, "code-block-copy-button")

export function CodeBlockContent({
  className,
  children,
  lines,
  style,
  wrap = false,
  lineNumbers = false,
  ...props
}: React.ComponentProps<"pre"> & {
  lines?: ReadonlyArray<React.ReactNode>
  wrap?: boolean
  lineNumbers?: boolean
}) {
  const rows = lines ?? (lineNumbers && typeof children === "string" ? children.replace(/\n$/u, "").split("\n") : null)
  return (
    <pre
      data-slot="code-block-content"
      data-wrap={wrap || undefined}
      data-numbered={lineNumbers || undefined}
      dir="ltr"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the code can overflow, so keyboard users need to reach it to scroll
      tabIndex={0}
      style={{ counterReset: "line 0", ...style }}
      className={cn(
        // oxlint-disable-next-line ren/require-companion-class -- the code block draws the focus ring around the content
        "min-h-0 min-w-0 scroll-fade-x scrollbar-thin overflow-auto overscroll-contain p-[4px_12px_12px] text-start font-mono text-(length:--ren-code-size) leading-relaxed outline-none data-wrap:scroll-fade-y data-wrap:wrap-break-word data-wrap:whitespace-pre-wrap [[data-slot=code-block-header]+&]:pt-[2px]",
        className,
      )}
      {...props}
    >
      <code
        data-slot="code-block-code"
        className="grid min-h-lh min-w-max content-start in-data-numbered:grid-cols-[auto_1fr] in-data-wrap:min-w-0 in-data-wrap:grid-cols-[minmax(0,1fr)] in-data-wrap:in-data-numbered:grid-cols-[auto_minmax(0,1fr)]"
      >
        {rows?.map((line, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a line's position is its identity
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        )) ?? children}
      </code>
    </pre>
  )
}

const CodeBlockLine = part(
  "span",
  "code-block-line",
  "relative -mx-3 block min-h-lh px-3 leading-[1.55] group-data-[size=sm]/code-block:-mx-2.5 group-data-[size=sm]/code-block:px-2.5 before:min-w-6 before:text-end before:text-muted-foreground in-data-numbered:col-span-2 in-data-numbered:grid in-data-numbered:grid-cols-subgrid in-data-numbered:gap-x-3 in-data-numbered:[counter-increment:line] in-data-numbered:before:content-[counter(line)] in-data-numbered:before:select-none in-data-numbered:supports-[content:counter(line)/'']:before:content-[counter(line)/'']",
  {
    children: (children) => (
      <span data-slot="code-block-line-content" className="min-w-0">
        {children == null || children === "" || (Array.isArray(children) && !children.length) ? "\n" : children}
      </span>
    ),
  },
)

export { useHighlightedCode } from "#hooks/use-highlighted-code"
