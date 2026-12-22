import type { ComponentProps, ReactElement } from "react"
import type { SettingsInfo } from "@ren/client"
import { Switch } from "@ren/ui/switch"
import { Preference } from "../lib/preference.js"
import type { settingsEditor } from "../lib/use-settings.js"
import { EditableText } from "./editable-text.js"
import { defaultModel, ModelPicker, modelSetting } from "./model-picker.js"
import { Row } from "./page.js"
import { Choice, type ChoiceOption } from "./settings-shared.js"

export function NameRow(
  props: Pick<ComponentProps<typeof EditableText>, "value" | "readOnly" | "onCommit"> & { label?: string },
) {
  return (
    <Row title="Name">
      <EditableText label="name" required {...props} />
    </Row>
  )
}

type DefaultModel = Pick<ComponentProps<typeof ModelPicker>, "models" | "loading"> & {
  description: string
  settings: Pick<ReturnType<typeof settingsEditor>, "current" | "readOnly" | "save">
  inherited?: SettingsInfo["model"]
}

export function DefaultModelRow({ settings, description, inherited, ...picker }: DefaultModel) {
  return (
    <Row title="Default model" description={description}>
      <span className="flex h-(--ui-ctl-lg) min-w-36 items-center justify-end">
        <ModelPicker
          {...picker}
          value={defaultModel(picker.models, settings.current.model, inherited)}
          disabled={settings.readOnly}
          onChange={(next) => void settings.save({ model: modelSetting(next) }).catch(() => undefined)}
        />
      </span>
    </Row>
  )
}

type Label = { title: string; description?: string | undefined }

function ChoiceRow<V extends string | number>({
  options,
  preference,
  ...row
}: Label & { preference: Preference.Info<V>; options: ReadonlyArray<ChoiceOption<V>> }) {
  const [value, onChange] = Preference.useSetting(preference)
  return (
    <Row {...row}>
      <Choice label={row.title} options={options} value={value} onChange={onChange} />
    </Row>
  )
}

export const setting = (preference: Pick<Preference.Info<unknown>, "key" | "isDefault">, row: ReactElement) => ({
  preference,
  row,
})

export function choice<V extends string | number>(
  title: string,
  preference: Preference.Info<V>,
  options: ReadonlyArray<ChoiceOption<V>>,
  description?: string,
) {
  return setting(preference, <ChoiceRow key={preference.key} {...{ title, description, options, preference }} />)
}

type Toggle = Pick<ComponentProps<typeof Switch>, "checked" | "disabled" | "onCheckedChange">

export function ToggleRow({ title, description, ...toggle }: Label & Toggle) {
  return (
    <Row title={title} description={description}>
      <Switch aria-label={title} {...toggle} />
    </Row>
  )
}

export function SwitchRow({ preference, ...row }: Label & { preference: Preference.Info<boolean> }) {
  const [checked, change] = Preference.useSetting(preference)
  return <ToggleRow {...row} checked={checked} onCheckedChange={change} />
}
