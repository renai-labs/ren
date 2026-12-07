import type { SessionModelChoice, SettingsInfo } from "@ren/client"
import { ModelTypes } from "@ren/schema/model-types"
import { useQueries } from "@tanstack/react-query"
import { Struct } from "effect"
import { IconX } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { RouterContext } from "../lib/router-context.js"
import { defaultModelRef, defaultModelSetting, ModelPicker } from "./model-picker.js"
import { Row, Rows, Section } from "./page.js"

type Defaults = NonNullable<SettingsInfo["defaultModels"]>

interface ModelTypeRow {
  readonly type: ModelTypes.Type
  readonly title: string
  readonly description: string
}

const modelTypeRows: ReadonlyArray<ModelTypeRow> = [
  { type: "image_generation", title: "Image model", description: "Agents make and edit images with it." },
  {
    type: "audio_transcription",
    title: "Transcription model",
    description: "Agents turn audio files into text with it.",
  },
  { type: "decisions", title: "Decision model", description: "Agents answer yes-or-no and choice questions with it." },
]

function DefaultModelRow(props: {
  row: ModelTypeRow
  models: ReadonlyArray<SessionModelChoice>
  own: Defaults
  inherited: Defaults | undefined
  placeholder: string
  clearLabel: string
  loading: boolean
  disabled: boolean | undefined
  onChange: (defaults: Defaults) => Promise<unknown>
}) {
  const type = props.row.type
  const chosen = props.own[type] ?? props.inherited?.[type]
  return (
    <Row title={props.row.title} description={`${props.row.description} Its provider pays for each call.`}>
      <span className="flex min-w-0 items-center gap-0.5">
        <ModelPicker
          models={props.models}
          value={chosen && defaultModelRef(chosen)}
          placeholder={props.placeholder}
          remember={false}
          loading={props.loading}
          disabled={props.disabled}
          onChange={(model) => void props.onChange({ ...props.own, [type]: defaultModelSetting(model) })}
        />
        {props.own[type] && !props.disabled ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`${props.clearLabel}: ${props.row.title.toLowerCase()}`}
            onClick={() => void props.onChange(Struct.omit(props.own, [type]))}
          >
            <IconX />
          </Button>
        ) : null}
      </span>
    </Row>
  )
}

export function DefaultModels(props: {
  description: string
  own: Defaults | undefined
  inherited?: Defaults | undefined
  placeholder: string
  clearLabel: string
  disabled?: boolean | undefined
  loading?: boolean | undefined
  onChange: (defaults: Defaults) => Promise<unknown>
}) {
  const { api } = RouterContext.useRouterContext()
  const lists = useQueries({
    queries: modelTypeRows.map((row) => api.provider.choices.queryOptions({ type: ModelTypes.modelType[row.type] })),
  })
  const own = props.own ?? {}
  const rows = modelTypeRows.flatMap((row, index) => {
    const list = lists[index]
    const models = list?.data?.models ?? []
    if (models.length === 0 && !own[row.type] && !props.inherited?.[row.type] && !list?.isPending) return []
    return [
      <DefaultModelRow
        key={row.type}
        row={row}
        models={models}
        own={own}
        inherited={props.inherited}
        placeholder={props.placeholder}
        clearLabel={props.clearLabel}
        loading={Boolean(list?.isPending || props.loading)}
        disabled={props.disabled}
        onChange={props.onChange}
      />,
    ]
  })
  if (rows.length === 0) return null
  return (
    <Section title="Image, transcription and decisions" description={props.description}>
      <Rows>{rows}</Rows>
    </Section>
  )
}
