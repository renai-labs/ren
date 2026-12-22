import { part } from "../lib/part.js"
import * as React from "react"
import { cn } from "cn"
import { OTPInput, OTPInputContext } from "input-otp"
import { IconMinus } from "@tabler/icons-react"

function InputOTP({ className, ...props }: React.ComponentProps<typeof OTPInput>) {
  return (
    <OTPInput
      data-slot="input-otp"
      containerClassName="cn-input-otp flex items-center has-disabled:opacity-50"
      spellCheck={false}
      className={cn("disabled:cursor-not-allowed", className)}
      {...props}
    />
  )
}

const InputOTPGroup = part(
  "div",
  "input-otp-group",
  "flex items-center rounded-lg has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 dark:has-aria-invalid:ring-destructive/40",
)

function InputOTPSlot({
  index,
  className,
  ...props
}: React.ComponentProps<"div"> & {
  index: number
}) {
  const inputOTPContext = React.useContext(OTPInputContext)
  const { char, hasFakeCaret, isActive } = inputOTPContext.slots[index] ?? {}

  return (
    <div
      data-slot="input-otp-slot"
      data-active={isActive}
      className={cn(
        "relative flex size-8 items-center justify-center border-y border-r border-(--ui-line-3) bg-(--ui-control) text-sm ui-label! ui-ink-primary ui-flat transition-all outline-none first:rounded-s-(--ui-r) first:border-l last:rounded-e-(--ui-r) aria-invalid:border-(--destructive)! data-[active=true]:z-10 data-[active=true]:border-(--ui-accent) data-[active=true]:ui-focus-inset [.cn-input-otp:has(input[aria-invalid=true])_&]:border-(--destructive)!",
        className,
      )}
      {...props}
    >
      {char}
      {hasFakeCaret ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-4 w-px animate-caret-blink bg-foreground duration-1000" />
        </div>
      ) : null}
    </div>
  )
}

const InputOTPSeparator = part("div", "input-otp-separator", "flex items-center", {
  role: "separator",
  children: <IconMinus />,
})

export { InputOTP, InputOTPGroup, InputOTPSlot, InputOTPSeparator }
