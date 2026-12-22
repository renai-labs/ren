import {
  createElement,
  type AriaAttributes,
  type AriaRole,
  type ComponentProps,
  type ElementType,
  type MouseEventHandler,
  type ReactNode,
} from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn, type ClassValue } from "cn"

type Tag = "a" | "button" | "div" | "span"
export const textControl =
  "w-full rounded-lg border border-input bg-card px-3 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
type Attributes = AriaAttributes & {
  role?: AriaRole
  onClick?: MouseEventHandler<HTMLDivElement>
  children?: ReactNode | ((content: ReactNode) => ReactNode)
} & Readonly<Record<`data-${string}`, string>>

export function usePart<T extends Tag>(
  defaultTagName: T,
  state: { slot: string; [name: string]: unknown },
  classes: string,
  input: useRender.ComponentProps<T>,
) {
  const { className, render, ...props }: useRender.ComponentProps<Tag> = input
  return useRender({
    defaultTagName,
    state,
    render,
    props: mergeProps<Tag>({ className: cn(classes, className) }, props),
  })
}

function renderer<T extends ElementType>(element: T, slot: string, attributes?: Attributes) {
  const { children, ...base } = attributes ?? {}
  const initial = { "data-slot": slot, ...base }
  return (
    props: { children?: ReactNode; className?: unknown },
    classes?: ClassValue,
    data?: Record<string, unknown>,
  ) => {
    const className = props.className
    return createElement(element, {
      ...initial,
      ...data,
      ...props,
      ...(classes !== undefined && { className: cn(classes, typeof className === "string" && className) }),
      ...(children !== undefined && { children: typeof children === "function" ? children(props.children) : children }),
    })
  }
}

export function part<T extends ElementType>(
  element: T,
  slot: string,
  classes?: string | string[],
  attributes?: Attributes,
) {
  const render = renderer(element, slot, attributes)
  return Object.assign((props: ComponentProps<T>) => render(props, classes), { displayName: slot })
}

export function variantPart<T extends ElementType, V extends object>(
  element: T,
  slot: string,
  defaults: V,
  styles: string | ((values: V) => ClassValue),
  attributes?: Attributes,
) {
  const render = renderer(element, slot, attributes)
  function Part(props: ComponentProps<T> & Partial<V>) {
    const rest = { ...props }
    const values = { ...defaults }
    const data: Record<string, unknown> = {}
    for (const key in defaults) {
      if (props[key] !== undefined) values[key] = props[key]
      data[`data-${key}`] = values[key]
      delete rest[key]
    }
    return render(rest, typeof styles === "function" ? styles(values) : styles, data)
  }
  Part.displayName = slot
  return Part
}

export function mediaPart<V extends string>(
  slot: string,
  initial: NoInfer<V>,
  classes: string,
  variants: Record<V, string>,
) {
  const base = "flex shrink-0 items-center justify-center [&_svg]:pointer-events-none"
  return variantPart<"div", { variant: V | null | undefined }>("div", slot, { variant: initial }, ({ variant }) => [
    base,
    classes,
    variant && variants[variant],
  ])
}
