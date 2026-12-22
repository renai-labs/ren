import { Link } from "@tanstack/react-router"
import { IconAlertCircle, IconArrowUpRight, IconChevronRight } from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button, buttonVariants } from "@ren/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { Spinner } from "@ren/ui/spinner"
import { cn } from "cn"
import type { TurnProblems } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { messageAction } from "./message-actions.js"

const actions = {
  ren: { label: "Use Ren model", handler: "onUseRenModel" },
  try: { label: "Try again", handler: "onTryAgain" },
  continue: { label: "Continue", handler: "onContinue" },
  model: { label: "Change model", handler: "onChangeModel" },
  billing: { label: "Add credits", to: "/settings/billing" },
  providers: { label: "Providers", to: "/settings/providers" },
  new: { label: "New chat", to: "/" },
  stop: { label: "Stop", handler: "onStop" },
} as const

const primary = { size: "sm", variant: "default" } as const

export function TurnProblem(props: {
  problem: Omit<TurnProblems.Problem, "fix"> & { fix: React.ReactNode }
  handlers: TurnProblems.Handlers
  text: string
  waiting?: boolean
}) {
  const { waiting, problem } = props
  const details = props.text.trim()
  const render = (id: TurnProblems.Action, index: number) => {
    const style = index ? messageAction : primary
    const action = actions[id]
    if ("to" in action)
      return (
        <Link key={id} to={action.to} className={buttonVariants(style)}>
          {action.label}
          <IconArrowUpRight data-icon="inline-end" />
        </Link>
      )
    const handler = props.handlers[action.handler]
    return handler ? (
      <Button key={id} {...style} onClick={handler}>
        {action.label}
      </Button>
    ) : null
  }
  return (
    <Alert
      data-chat-part="turn-problem"
      data-waiting={waiting || undefined}
      className={cn(
        "animate-in gap-x-3 duration-200 ease-out fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none",
        waiting ? "*:[svg]:text-muted-foreground" : "*:[svg]:text-destructive",
      )}
    >
      {waiting ? <Spinner /> : <IconAlertCircle />}
      <AlertTitle>{problem.title}</AlertTitle>
      <AlertDescription>{problem.fix}</AlertDescription>
      {problem.actions.length > 0 || details ? (
        <Collapsible className="col-start-2 flex min-w-0 flex-col">
          <div className="flex flex-wrap items-center gap-1 pt-3">
            {problem.actions.map(render)}
            {details ? (
              <CollapsibleTrigger render={<Button {...messageAction} />}>
                Details
                <IconChevronRight
                  data-icon="inline-end"
                  className="transition-transform duration-150 ease-out group-aria-expanded/button:rotate-90"
                />
              </CollapsibleTrigger>
            ) : null}
          </div>
          {details ? (
            <CollapsibleContent className="pt-1 font-mono text-xs/5 wrap-break-word whitespace-pre-wrap text-muted-foreground">
              {details}
            </CollapsibleContent>
          ) : null}
        </Collapsible>
      ) : null}
    </Alert>
  )
}

export function TurnRetrying(props: { retrying: TurnProblems.Retrying; handlers: TurnProblems.Handlers }) {
  const retrying = props.retrying
  const seconds = ChatReact.useSecondsUntil(retrying.at)
  const fix = (
    <span className="tabular-nums">
      {seconds > 0 ? `Trying again in ${seconds}s…` : "Trying again now…"}
      {retrying.attempt > 1 ? ` (attempt ${retrying.attempt})` : null}
    </span>
  )
  const problem = { title: retrying.title, actions: ["stop"], fix } as const
  return <TurnProblem waiting problem={problem} text={retrying.text} handlers={props.handlers} />
}
