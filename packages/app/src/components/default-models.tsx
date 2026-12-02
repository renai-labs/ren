import type { SessionModelChoice, SettingsInfo } from "@ren/client"
import { ModelTypes } from "@ren/schema/model-types"
import { useQueries } from "@tanstack/react-query"
import { Struct } from "effect"
import { IconX } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { RouterContext } from "../lib/router-context.js"
import { ModelPicker } from "./model-picker.js"
import { Row, Rows, Section } from "./page.js"

type Defaults = NonNullable<SettingsInfo["defaultModels"]>

interface Tool {
  readonly type: ModelTypes.Type
  readonly title: string
  readonly use: string
}

const tools: ReadonlyArray<Tool> = [
  { type: "image_generation", title: "Image model", use: "Agents make and edit images with it." },
  { type: "audio_transcription", title: "Transcription model", use: "Agents turn audio files into text with it." },
  { type: "decisions", title: "Decision model", use: "Agents answer yes-or-no and choice questions with it." },
]

function ToolModel(props: {
  tool: Tool
  models: ReadonlyArray<SessionModelChoice>
  own: Defaults
  inherited: Defaults | undefined
  placeholder: string
  clearLabel: string
  loading: boolean
  disabled: boolean | undefined
  onChange: (defaults: Defaults) => Promise<unknown>
}) {
  const type = props.tool.type
  const chosen = props.own[type] ?? props.inherited?.[type]
  return (
    <Row title={props.tool.title} description={`${props.tool.use} Its provider pays for each call.`}>
      <span className="flex min-w-0 items-center gap-0.5">
        <ModelPicker
          models={props.models}
          value={chosen && { id: chosen.modelId, providerID: chosen.providerId }}
          placeholder={props.placeholder}
          remember={false}
          loading={props.loading}
          disabled={props.disabled}
          onChange={(model) =>
            void props.onChange({ ...props.own, [type]: { providerId: model.providerID, modelId: model.id } })
          }
        />
        {props.own[type] && !props.disabled ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`${props.clearLabel}: ${props.tool.title.toLowerCase()}`}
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
    queries: tools.map((tool) => api.provider.choices.queryOptions({ type: ModelTypes.modelType[tool.type] })),
  })
  const own = props.own ?? {}
  const rows = tools.flatMap((tool, index) => {
    const list = lists[index]
    const models = list?.data?.models ?? []
    if (models.length === 0 && !own[tool.type] && !props.inherited?.[tool.type] && !list?.isPending) return []
    return [
      <ToolModel
        key={tool.type}
        tool={tool}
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
    <Section title="Tool models" description={props.description}>
      <Rows>{rows}</Rows>
    </Section>
  )
}
