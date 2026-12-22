import { part, textControl } from "../lib/part.js"
import * as React from "react"
import { Questionnaire as QuestionnairePrimitive } from "@shadcn/react/questionnaire"
import { cn } from "cn"

import { buttonVariants } from "#components/button"
import { IconCheck } from "@tabler/icons-react"

export const Questionnaire = part(
  QuestionnairePrimitive.Root,
  "questionnaire",
  "flex w-full min-w-0 flex-col gap-[12px]",
)
export const QuestionnaireProgress = part(
  QuestionnairePrimitive.Progress,
  "questionnaire-progress",
  "ui-hint min-h-lh w-fit min-w-[14ch] tabular-nums",
)

export const QuestionnaireItem = part(
  QuestionnairePrimitive.Item,
  "questionnaire-item",
  // oxlint-disable-next-line ren/require-companion-class -- the fieldset takes focus only from script, to start keyboard answering
  "flex min-w-0 flex-col gap-4 border-0 p-0 outline-none",
)

export const QuestionnaireTitle = part(
  QuestionnairePrimitive.Title,
  "questionnaire-title",
  "ui-weight-medium ui-ink-primary ui-text-regular ui-leading-normal mb-4 font-heading text-pretty has-[~[data-slot=questionnaire-description]]:mb-0",
)
export const QuestionnaireDescription = part(
  QuestionnairePrimitive.Description,
  "questionnaire-description",
  "ui-caption ui-weight-normal ui-leading-normal text-pretty",
)
export const QuestionnaireChoices = part(
  QuestionnairePrimitive.Choices,
  "questionnaire-choices",
  "group/questionnaire-choices grid min-w-0 gap-[2px]",
)

export const QuestionnaireChoice: (
  props: React.ComponentProps<typeof QuestionnairePrimitive.Choice>,
) => React.ReactElement = part(
  QuestionnairePrimitive.Choice,
  "questionnaire-choice",
  [
    "group/questionnaire-choice relative flex min-h-[36px] cursor-pointer items-start gap-2.5 rounded-(--ui-r) border border-transparent bg-transparent p-[8px_10px] text-start text-sm ui-ink-secondary transition-colors outline-none select-none hover:not-data-checked:bg-(--ui-hover) has-[>input:focus-visible]:ring-3 has-[>input:focus-visible]:ring-ring/50 data-invalid:border-[color:color-mix(in_srgb,var(--destructive)_50%,transparent)] data-checked:bg-(--ui-control-active) data-checked:ui-ink-primary data-checked:not-data-invalid:border-(--ui-edge) [&:has(:focus-visible)]:ui-focus-inset",
    "data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
  ],
  {
    children: (children) => (
      <>
        <QuestionnairePrimitive.ChoiceInput
          data-slot="questionnaire-choice-input"
          className="absolute inset-0 z-10 size-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          data-slot="questionnaire-choice-indicator"
          className="pointer-events-none relative flex size-4 shrink-0 translate-y-[--spacing(0.45)] items-center justify-center rounded-sm border border-(--ui-line-menu) group-data-[type=radio]/questionnaire-choice:rounded-full group-data-checked/questionnaire-choice:bg-primary group-data-checked/questionnaire-choice:text-primary-foreground dark:bg-input/30 dark:group-data-checked/questionnaire-choice:bg-primary group-has-[[data-slot=questionnaire-choice-description]]/questionnaire-choice:translate-y-0.5"
        >
          <span
            data-slot="questionnaire-choice-indicator-dot"
            className="hidden size-2 rounded-full bg-primary-foreground group-data-[type=checkbox]/questionnaire-choice:hidden group-data-checked/questionnaire-choice:block"
          />
          <IconCheck
            data-slot="questionnaire-choice-indicator-check"
            className="hidden size-3.5 group-data-[type=radio]/questionnaire-choice:hidden group-data-checked/questionnaire-choice:block"
          />
        </span>
        <QuestionnairePrimitive.ChoiceLabel
          data-slot="questionnaire-choice-label"
          className="flex min-w-0 flex-1 flex-col gap-0.5 leading-snug"
        >
          {children}
        </QuestionnairePrimitive.ChoiceLabel>
        <QuestionnairePrimitive.ChoiceShortcut
          data-slot="questionnaire-choice-shortcut"
          className="pointer-events-none ms-auto hidden size-[20px] shrink-0 translate-y-[--spacing(0.45)] items-center justify-center rounded-(--ui-r-sm) border border-(--ui-line-3) bg-(--ui-control) [font-family:inherit] ui-caption leading-none ui-weight-medium group-data-shortcut/questionnaire-choice:inline-flex group-has-[[data-slot=questionnaire-choice-description]]/questionnaire-choice:translate-y-0.5"
        />
      </>
    ),
  },
)

export const QuestionnaireChoiceDescription = part("span", "questionnaire-choice-description", "ui-caption")

export function QuestionnaireInput({ className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Input>) {
  return (
    <div data-slot="questionnaire-input-wrapper" className="group/questionnaire-input relative w-full min-w-0">
      <QuestionnairePrimitive.Input
        data-slot="questionnaire-input"
        className={cn(
          textControl,
          "h-8 min-h-11 min-w-0 bg-transparent px-2.5 py-1 transition-[color,box-shadow,background-color] selection:bg-primary selection:text-primary-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none sm:min-h-0 dark:bg-input/30",
          className,
        )}
        {...props}
      />
    </div>
  )
}

export const QuestionnaireError = part(
  QuestionnairePrimitive.Error,
  "questionnaire-error",
  "ui-weight-normal ui-text-mini ui-leading-compact mt-2 text-pretty text-(--destructive)",
)
export const QuestionnaireActions = part(
  "div",
  "questionnaire-actions",
  "grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-[6px] sm:min-h-8",
)

type Navigation = "Previous" | "Skip" | "Next" | "Submit"

function navigation(name: Navigation, column: string, variant: "outline" | "default") {
  const Control = QuestionnairePrimitive[name]
  return ({ children, className, ...props }: React.ComponentProps<typeof QuestionnairePrimitive.Previous>) => (
    <Control
      data-slot={`questionnaire-${name.toLowerCase()}`}
      data-size="default"
      data-variant={variant}
      className={cn(buttonVariants({ variant }), "row-start-1 min-h-11 sm:min-h-0", column, className)}
      {...props}
    >
      {children ?? name}
    </Control>
  )
}

const last = "col-start-3 justify-self-end"
export const QuestionnairePrevious = navigation("Previous", "col-start-1 justify-self-start", "outline")
export const QuestionnaireSkip = navigation("Skip", "col-start-2 justify-self-end", "outline")
export const QuestionnaireNext = navigation("Next", last, "default")
export const QuestionnaireSubmit = navigation("Submit", last, "default")
