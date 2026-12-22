import { getRouteApi } from "@tanstack/react-router"
import { useModels } from "../../lib/use-models.js"
import { EditableText } from "../../components/editable-text.js"
import { InstructionsField } from "../../components/instructions-field.js"
import { MemoryFiles } from "../../components/memory-files.js"
import { PermissionRules, PermissionRulesSample } from "../../components/permission-rules.js"
import { DefaultModelRow, NameRow } from "../../components/preference-rows.js"
import { SpaceAvatar } from "../../components/resource-avatar.js"
import { ResourceIconPicker } from "../../components/resource-icon-picker.js"
import { Row, Rows, SectionLoading } from "../../components/page.js"
import { useSpaceUpdate } from "../../lib/use-spaces.js"
import { useInheritedRules, useOrganizationDefaults, useSpaceSettings } from "../../lib/use-settings.js"
import { useSpace } from "./use-space.js"

const memoryRoute = getRouteApi("/_authed/_shell/spaces/$spaceId/memory")

export function SpaceMemory() {
  const spaceId = memoryRoute.useParams({ select: (params) => params.spaceId })
  const search = memoryRoute.useSearch()
  return <MemoryFiles key={search.folder ?? ""} spaceId={spaceId} folder={search.folder ?? ""} file={search.file} />
}

export function SpaceInstructionsTab() {
  const settings = useSpaceSettings(useSpace().id)
  return (
    <InstructionsField
      label="Space instructions"
      {...settings.instructions}
      placeholder={"# Space instructions\n\n- How agents should work in this space."}
    />
  )
}

export function SpacePermissionsTab() {
  const settings = useSpaceSettings(useSpace().id)
  const rules = useInheritedRules()
  const loading = settings.loading || rules.loading
  return (
    <SectionLoading resource="permissions" loading={loading}>
      {loading ? (
        <PermissionRulesSample />
      ) : (
        <PermissionRules {...settings.permissions} inherited={rules.inherited} scopeName="This space" />
      )}
    </SectionLoading>
  )
}

export function SpaceSettingsTab() {
  const space = useSpace()
  const settings = useSpaceSettings(space.id)
  const models = useModels()
  const organization = useOrganizationDefaults()
  const save = useSpaceUpdate(space.id).saveAsync
  const readOnly = !space.canUpdate
  return (
    <Rows>
      <Row title="Icon" description="Shown in the sidebar and the spaces list.">
        <ResourceIconPicker
          label="Space icon"
          className="rounded-lg"
          value={space.icon}
          disabled={readOnly}
          onChange={(icon) => save({ icon }, { silent: true })}
        >
          <SpaceAvatar space={space} className="size-9 rounded-lg" />
        </ResourceIconPicker>
      </Row>
      <NameRow label="space name" value={space.name} readOnly={readOnly} onCommit={(name) => save({ name })} />
      <Row title="Description">
        <EditableText
          label="space description"
          value={space.description ?? ""}
          placeholder="No description"
          multiline
          readOnly={readOnly}
          onCommit={(description) => save({ description: description || null })}
        />
      </Row>
      <DefaultModelRow
        description="New chats in this space start with it."
        settings={settings}
        inherited={organization.data?.settings.model}
        models={models.models}
        loading={models.loading || settings.loading}
      />
    </Rows>
  )
}
