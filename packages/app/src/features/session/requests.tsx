import { useState } from "react"
import type { Effect } from "effect"
import type { ChatSession } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { Session } from "@ren/schema/session"
import { Form } from "@ren/schema/form"
import type { Permission } from "@ren/schema/permission"
import { IconGhostFilled, IconShieldQuestion, IconWorld, IconX } from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@ren/ui/card"
import { Item, ItemActions, ItemMedia, ItemSummary } from "@ren/ui/item"
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@ren/ui/questionnaire"
import { ActionButton, actionButton } from "../../components/action-form.js"
import { CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { reportFailure } from "../../lib/errors.js"

type Answer = (chat: ChatSession.ChatSession) => Effect.Effect<unknown, unknown>

interface Reply {
  owner: Session.ID
  pending: boolean
  settle: (answer: Answer, title: string) => void
}

function PermissionRequest(props: Reply & { request: Permission.Request }) {
  const request = props.request
  const choice = (reply: Permission.Reply) => ({
    size: "sm" as const,
    disabled: props.pending,
    onClick: () =>
      props.settle(
        (chat) => chat.replyPermission(props.owner, request.id, reply),
        "Could not answer the permission request",
      ),
  })
  const title = request.save?.length ? request.save.join(", ") : undefined
  return (
    <section
      aria-label="Permission request"
      data-chat-request=""
      className="flex animate-in flex-col gap-3 p-4 duration-200 ease-out fade-in-0 slide-in-from-bottom-1 motion-reduce:slide-in-from-bottom-0"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-chart-3">
          <IconShieldQuestion className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">Allow Ren to {request.action}?</span>
          <span className="text-sm text-muted-foreground">
            {request.message ?? "Ren asks before it does this. You can allow it once or every time."}
          </span>
        </div>
      </div>
      {request.resources.length > 0 ? (
        <CodeBlock size="sm" className="ml-11 w-auto">
          <CodeBlockContent wrap className="max-h-32">
            {request.resources.join("\n")}
          </CodeBlockContent>
        </CodeBlock>
      ) : null}
      <div className="ml-11 flex flex-wrap items-center gap-2">
        <ActionButton {...choice("once")} pending={props.pending}>
          Allow once
        </ActionButton>
        <Button {...choice("always")} variant="outline" title={title}>
          Always allow
        </Button>
        <Button {...choice("reject")} variant="ghost" className="text-muted-foreground">
          Deny
        </Button>
      </div>
    </section>
  )
}

function QuestionForm(props: Reply & { form: Form.Info; expired: boolean }) {
  const form = props.form
  const questions = form.fields.filter(Form.isQuestion).map((field) => ({
    name: field.key,
    required: field.required === true,
    multiple: field.type === "multiselect",
    title: field.description ?? field.title ?? form.title,
    choices: field.options ?? [],
    custom: field.custom !== false || !field.options?.length,
  }))
  const dismiss = () => props.settle((chat) => chat.cancelForm(props.owner, form.id), "Could not dismiss the question")
  return (
    <Card size="sm" data-chat-request="">
      <CardHeader>
        <CardTitle>{questions.length > 1 ? "Ren has a few questions" : "Ren has a question"}</CardTitle>
        {props.expired ? (
          <CardDescription>This question expired. Your answer goes to the chat as a new message.</CardDescription>
        ) : null}
        <CardAction>
          <IconButton icon={IconX} aria-label="Dismiss" disabled={props.pending} onClick={dismiss} />
        </CardAction>
      </CardHeader>
      <CardContent>
        <Questionnaire
          key={form.id}
          items={questions}
          shortcuts="letters"
          ref={(node) => {
            if (node && document.activeElement === document.body)
              node.querySelector<HTMLElement>("fieldset:not([hidden])")?.focus({ preventScroll: true })
          }}
          onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            const answer = Form.answer(form, (key) => data.getAll(key))
            props.settle((chat) => chat.replyForm(props.owner, form.id, answer), "Could not send your answer")
          }}
        >
          {questions.length > 1 ? <QuestionnaireProgress /> : null}
          {questions.map(({ title, choices, custom, ...item }) => (
            <QuestionnaireItem key={item.name} {...item}>
              <QuestionnaireTitle>{title}</QuestionnaireTitle>
              {item.multiple ? <QuestionnaireDescription>Select all that apply.</QuestionnaireDescription> : null}
              <QuestionnaireChoices>
                {choices.map((option) => (
                  <QuestionnaireChoice key={option.value} value={option.value}>
                    <span className="font-medium">{option.label}</span>
                    {option.description ? (
                      <QuestionnaireChoiceDescription>{option.description}</QuestionnaireChoiceDescription>
                    ) : null}
                  </QuestionnaireChoice>
                ))}
                {custom ? <QuestionnaireInput aria-label="Type your own answer" placeholder="Something else…" /> : null}
              </QuestionnaireChoices>
              <QuestionnaireError />
            </QuestionnaireItem>
          ))}
          <QuestionnaireActions>
            <QuestionnairePrevious />
            <QuestionnaireSkip />
            <QuestionnaireNext />
            <QuestionnaireSubmit disabled={props.pending}>Send</QuestionnaireSubmit>
          </QuestionnaireActions>
        </Questionnaire>
      </CardContent>
    </Card>
  )
}

function WebSearchConsent(props: Reply & { form: Form.Info }) {
  const answer = (selection: string | false) =>
    props.settle((chat) => chat.replyWebSearch(props.form, selection), "Could not answer the web search request")
  return (
    <Item variant="outline" className="bg-card">
      <ItemMedia variant="icon">
        <IconWorld />
      </ItemMedia>
      <ItemSummary description="Ren wants to search the web for this chat.">Allow web search?</ItemSummary>
      <ItemActions>
        {actionButton("Not now", () => answer(false), { variant: "outline", size: "sm", disabled: props.pending })}
        <ActionButton size="sm" pending={props.pending} onClick={() => answer("random")}>
          Enable
        </ActionButton>
      </ItemActions>
    </Item>
  )
}

export function ChatRequests(props: {
  root: Session.ID
  sessionID: Session.ID
  permission: Permission.Request | undefined
  permissionTitle: string
  form: Form.Info | undefined
  formTitle: string
  formExpired: boolean
  onOpen: (id: Session.ID) => void
}) {
  const [sending, setSending] = useState<string>()
  const send = ChatReact.useAction(props.root, (chat, answer: Answer) => answer(chat))
  const request = props.permission ?? props.form
  if (!request) return null
  const owner = Session.ID.make(request.sessionID)
  const pending = sending === request.id
  const settle = (answer: Answer, title: string) => {
    if (pending) return
    setSending(request.id)
    void send(answer)
      .catch(reportFailure(title))
      .finally(() => setSending((current) => (current === request.id ? undefined : current)))
  }
  const reply = { owner, pending, settle }
  const content = () => {
    if ("action" in request) return <PermissionRequest {...reply} request={request} />
    if (request.kind === "websearch.provider") return <WebSearchConsent {...reply} form={request} />
    return <QuestionForm {...reply} form={request} expired={props.formExpired} />
  }
  if (owner === props.sessionID) return content()
  const title = props.permission ? props.permissionTitle : props.formTitle
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
        <IconGhostFilled className="size-4" />
        <span className="truncate">{title} needs your input</span>
        {actionButton("Open subagent", () => props.onOpen(owner), { size: "sm", className: "ml-auto" })}
      </div>
      {content()}
    </div>
  )
}
