import { IconFolder } from "@tabler/icons-react"
import { Cause } from "effect"
import { AsyncResult } from "effect/reactivity"
import { WorkspacePending } from "../../../../src/components/workspace-pending.js"
import { text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Workspace pending",
  section: "Files and code",
  description:
    "What a panel that needs the chat's machine shows while the machine starts or after it failed (WorkspacePending): a spinner, or the failure with Try again. Used by the file browser, the app list and the custom app dialog; the result comes from the chat's workspace atom.",
  source: ["packages/app/src/components/workspace-pending.tsx"],
  dropped: "Account and Quantity: one panel, no permissions.",
  width: 560,
  height: 320,
  controls: {
    data: control.data([
      { value: "pending", label: "Starting the machine" },
      { value: "failed", label: "Failed" },
    ]),
    title: control.text("Title", "Files aren’t available"),
    message: control.text("Failure message", "The machine for this chat stopped before it finished starting."),
  },
  presets: [
    { label: "Long failure", values: { data: "failed", message: text.paragraph } },
    {
      label: "Unbreakable failure",
      values: { data: "failed", message: text.url },
      note: "A URL in the message wraps anywhere.",
    },
  ],
  render: (ctx) => (
    <div className="flex h-full flex-col">
      <WorkspacePending
        result={
          ctx.is("data", "failed")
            ? AsyncResult.failure(Cause.fail(new Error(ctx.text("message"))))
            : AsyncResult.initial(true)
        }
        icon={<IconFolder />}
        title={ctx.text("title")}
        onRetry={() => undefined}
      />
    </div>
  ),
})
