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
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const choices = [
  { value: "retry", label: "Retry three times", description: "2s, 8s and 30s apart, then mark the delivery failed." },
  { value: "queue", label: "Queue and retry for a day", description: "Back off up to an hour between attempts." },
  { value: "drop", label: "Drop it", description: "Keep today's behaviour: one attempt only." },
  { value: "ask", label: "Ask the receiver's owner", description: "Post in the channel and wait for an answer." },
]

const followUps = [
  "Which channels should get the retries?",
  "Should a failed delivery notify anyone?",
  "Keep the response body for how long?",
  "Do you want this behind a flag?",
]

interface Question {
  key: string
  title: string
  multiple: boolean
  options: ReadonlyArray<{ value: string; label: string; description: string }>
}

function questionsOf(ctx: Ctx): ReadonlyArray<Question> {
  const count = Math.max(0, ctx.number("options"))
  const options = Array.from({ length: count }, (_unused, index) => {
    const choice = choices[index % choices.length]!
    return index === 0
      ? { value: choice.value, label: ctx.text("choice"), description: ctx.text("detail") }
      : { ...choice, value: `${choice.value}-${index}`, label: index < choices.length ? choice.label : `${choice.label} (${index + 1})` }
  })
  return Array.from({ length: Math.max(ctx.is("state", "second") ? 2 : 1, ctx.number("questions")) }, (_unused, index) => ({
    key: `q${index + 1}`,
    title: index === 0 ? ctx.text("title") : followUps[(index - 1) % followUps.length]!,
    multiple: ctx.is("kind", "multiple"),
    options,
  }))
}

function Form(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const questions = questionsOf(ctx)
  const shortcuts = ctx.get("shortcuts")
  return (
    <Questionnaire
      items={questions.map((question) => ({
        name: question.key,
        required: ctx.on("required"),
        choices: question.options.map((option) => ({ value: option.value })),
      }))}
      {...(shortcuts === "none" ? {} : { shortcuts: shortcuts === "numbers" ? ("numbers" as const) : ("letters" as const) })}
      onSubmit={(event) => event.preventDefault()}
    >
      {questions.length > 1 ? <QuestionnaireProgress /> : null}
      {questions.map((question) => (
        <QuestionnaireItem key={question.key} name={question.key} required={ctx.on("required")} multiple={question.multiple}>
          <QuestionnaireTitle>{question.title}</QuestionnaireTitle>
          {question.multiple ? <QuestionnaireDescription>Select all that apply.</QuestionnaireDescription> : null}
          <QuestionnaireChoices>
            {question.options.map((option) => (
              <QuestionnaireChoice key={option.value} value={option.value}>
                <span className="font-medium">{option.label}</span>
                {ctx.on("descriptions") && option.description ? (
                  <QuestionnaireChoiceDescription>{option.description}</QuestionnaireChoiceDescription>
                ) : null}
              </QuestionnaireChoice>
            ))}
            {ctx.on("custom") || question.options.length === 0 ? (
              <QuestionnaireInput aria-label="Type your own answer" placeholder="Something else…" />
            ) : null}
          </QuestionnaireChoices>
          <QuestionnaireError />
        </QuestionnaireItem>
      ))}
      <QuestionnaireActions>
        <QuestionnairePrevious />
        <QuestionnaireSkip />
        <QuestionnaireNext />
        <QuestionnaireSubmit disabled={ctx.is("state", "sending")}>Send</QuestionnaireSubmit>
      </QuestionnaireActions>
    </Questionnaire>
  )
}

export default story({
  title: "Questionnaire",
  section: "Chat kit",
  description:
    "Ren's questions in a chat, one at a time: the question, its choices (radio or checkboxes, with letter shortcuts), an optional free answer, and Previous, Skip, Next and Send. The chat's request card (features/session/requests.tsx) feeds it from the brain's form request.",
  source: ["packages/ui/src/components/questionnaire.tsx"],
  dropped:
    "Data and Account (the request card passes the form). A disabled choice or question: the app never sets one. The card around it, Dismiss and the expired line are the Requests story's.",
  width: 560,
  controls: {
    state: control.state(
      [
        { value: "unanswered", label: "Unanswered" },
        { value: "answered", label: "First choice picked" },
        { value: "typed", label: "Own answer typed" },
        {
          value: "invalid",
          label: "Sent with no answer (required error)",
        },
        { value: "second", label: "On the second question (Previous shows)" },
        { value: "sending", label: "Sending (Send disabled)" },
      ],
      "unanswered",
    ),
    kind: control.select(
      "Kind",
      [
        { value: "single", label: "One answer (radio)" },
        { value: "multiple", label: "Several answers (checkboxes)" },
      ],
      "single",
    ),
    required: control.boolean("Required", true, { help: "Off: Skip shows and Send works with no answer." }),
    custom: control.boolean("Own answer field (QuestionnaireInput)", true, {
      help: "A question with no choices always has it.",
    }),
    descriptions: control.boolean("Choice descriptions", true),
    shortcuts: control.select(
      "Shortcuts",
      [
        { value: "letters", label: "Letters (as the app)" },
        { value: "numbers", label: "Numbers" },
        { value: "none", label: "None" },
      ],
      "letters",
    ),
    questions: control.quantity("Questions", 1, [1, 3, 12]),
    options: control.quantity("Choices", 3, [0, 1, 3, 12, 30]),
    title: control.text("Question", "How should failed webhook deliveries be retried?"),
    choice: control.text("First choice", "Retry three times"),
    detail: control.text("First choice's description", "2s, 8s and 30s apart, then mark the delivery failed.", {
      when: { descriptions: [true] },
    }),
  },
  presets: [
    { label: "Three questions, on the second", values: { questions: 3, state: "second" } },
    { label: "Select all that apply", values: { kind: "multiple", state: "answered" } },
    { label: "Free answer only", values: { options: 0 } },
    { label: "Optional (Skip)", values: { required: false, questions: 3 } },
    { label: "Thirty choices", values: { options: 30 } },
    { label: "Long question and choice", values: { title: text.paragraph, choice: text.sentences, detail: text.sentences } },
    {
      label: "Unbreakable, narrow",
      values: { title: text.unbreakable, choice: text.unbreakable, detail: text.url },
      width: 320,
    },
    { label: "Right-to-left", values: { title: shape.rtl, choice: shape.mixed, detail: shape.rtl } },
  ],
  render: (ctx) => <Form ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "unanswered") return
    if (state === "typed") {
      await play.type("Retry only Slack, and only for 5xx", "[data-slot=questionnaire-input]")
      return
    }
    if (state === "invalid") {
      await play.click("[data-slot=questionnaire-submit]:not([hidden]), [data-slot=questionnaire-next]:not([hidden])")
      return
    }
    if (ctx.number("options") > 0) await play.click("[data-slot=questionnaire-choice-input]")
    else await play.type("Retry only Slack", "[data-slot=questionnaire-input]")
    if (state === "second") await play.click("[data-slot=questionnaire-next]")
  },
})
