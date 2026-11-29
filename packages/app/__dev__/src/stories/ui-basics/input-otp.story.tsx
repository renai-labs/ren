import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@ren/ui/input-otp"
import { useState } from "react"
import { control, story } from "../../kit/story.js"

const slot =
  "*:data-[slot=input-otp-slot]:h-12 *:data-[slot=input-otp-slot]:w-10 *:data-[slot=input-otp-slot]:text-xl sm:*:data-[slot=input-otp-slot]:w-11"
const code = "482913"

function Code(props: { initial: string; verifying: boolean; disabled: boolean; invalid: boolean }) {
  const [value, setValue] = useState(props.initial)
  return (
    <InputOTP
      maxLength={6}
      value={value}
      onChange={setValue}
      readOnly={props.verifying}
      disabled={props.disabled}
      aria-invalid={props.invalid || undefined}
      aria-label="Verification code"
    >
      <InputOTPGroup className={slot}>
        {[0, 1, 2].map((index) => (
          <InputOTPSlot key={index} index={index} aria-label={`Code digit ${index + 1}`} />
        ))}
      </InputOTPGroup>
      <InputOTPSeparator className="mx-1 sm:mx-2" />
      <InputOTPGroup className={slot}>
        {[3, 4, 5].map((index) => (
          <InputOTPSlot key={index} index={index} aria-label={`Code digit ${index + 1}`} />
        ))}
      </InputOTPGroup>
    </InputOTP>
  )
}

export default story({
  title: "One-time code",
  section: "Forms",
  description:
    "The six boxes for the emailed sign-in code on the verify step of sign-in and sign-up. The user types or pastes the code; it submits itself when the sixth digit lands.",
  source: ["packages/ui/src/components/input-otp.tsx"],
  dropped:
    "Data and Account (the code is typed). Content: digits only, the field takes nothing else. The error message and Resend link belong to the auth form's story.",
  controls: {
    state: control.state(
      [
        { value: "focused", label: "Focused: caret in the next box" },
        { value: "idle", label: "Not focused" },
        {
          value: "invalid",
          label: "Wrong code (aria-invalid)",
          note: "Light mode draws no error on the boxes: aria-invalid sits on the hidden input, and the slot and group styles look for it on themselves. Dark mode is fixed in fixes/ui-basics.css.",
        },
        { value: "verifying", label: "Verifying (read-only)" },
        { value: "disabled", label: "Disabled" },
      ],
      "focused",
    ),
    filled: control.quantity("Digits typed", 0, [0, 1, 3, 5, 6]),
  },
  presets: [
    { label: "Half typed", values: { filled: 3 } },
    { label: "Complete, verifying", values: { filled: 6, state: "verifying" } },
    { label: "Wrong code", values: { filled: 6, state: "invalid" } },
  ],
  render: (ctx) => (
    <Code
      key={`${ctx.get("state")}-${ctx.number("filled")}`}
      initial={code.slice(0, Math.min(6, ctx.number("filled")))}
      verifying={ctx.is("state", "verifying")}
      disabled={ctx.is("state", "disabled")}
      invalid={ctx.is("state", "invalid")}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "idle", "disabled")) return
    await play.focus("[data-input-otp]")
  },
})
