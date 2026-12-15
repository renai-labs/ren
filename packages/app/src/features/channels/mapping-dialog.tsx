import { useState } from "react"
import type { ChannelInstallInfo, ChannelMappingInfo, ChannelTrigger, SpaceInfo } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Button } from "@ren/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@ren/ui/dialog"
import { Checkbox } from "@ren/ui/checkbox"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@ren/ui/field"
import { Spinner } from "@ren/ui/spinner"
import { ChannelMark } from "../../components/channel-mark.js"
import { Choice } from "../../components/settings-shared.js"
import { RouterContext } from "../../lib/router-context.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage } from "../../lib/errors.js"

export function MappingDialog(props: {
  install: ChannelInstallInfo
  place: { id: string; name: string }
  mapping: ChannelMappingInfo | undefined
  spaces: ReadonlyArray<SpaceInfo>
  triggers: ReadonlyArray<ChannelTrigger>
  onClose: () => void
}) {
  const { api } = RouterContext.useRouterContext()
  const save = useMutation(api["channel-mapping"].create.mutationOptions())
  const defaults = props.mapping
    ? Channels.settingsOf(props.mapping)
    : { spaceId: "", fallback: false, fallbackUserId: undefined, agentId: undefined, triggers: [] }
  const [spaceId, setSpaceId] = useState(defaults.spaceId)
  const [sender, setSender] = useState(defaults.fallback ? (defaults.fallbackUserId ?? "") : "")
  const [triggers, setTriggers] = useState(defaults.triggers)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.onClose()
      }}
    >
      <DialogContent className="gap-6 p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <ChannelMark provider={props.install.provider} className="size-5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{Channels.label(props.install.provider, props.place.name)}</span>
          </DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault()
            if (!spaceId) return
            save.mutate(
              {
                ...(props.mapping
                  ? Channels.settingsOf(props.mapping)
                  : { installId: props.install.id, place: props.place.id }),
                spaceId,
                agentId: defaults.spaceId === spaceId ? defaults.agentId : undefined,
                fallback: sender !== "",
                fallbackUserId: sender || undefined,
                triggers,
              },
              { onSuccess: props.onClose },
            )
          }}
        >
          <FieldGroup className="gap-5">
            <Field>
              <FieldLabel>Space</FieldLabel>
              <Choice
                label="Space"
                value={spaceId}
                options={[
                  { value: "", label: "Choose a space" },
                  ...props.spaces.map((space) => ({ value: space.id, label: space.name })),
                ]}
                className="w-full"
                disabled={save.isPending}
                onChange={(value) => {
                  setSpaceId(value)
                  setSender("")
                }}
              />
              {props.spaces.length === 0 ? <FieldDescription>Join or create a space first.</FieldDescription> : null}
            </Field>
            <FallbackSender
              key={spaceId}
              spaceId={spaceId}
              value={sender}
              onChange={setSender}
              disabled={save.isPending}
            />
            {props.triggers.length ? (
              <FieldSet className="gap-0">
                <FieldLegend variant="label">Start a chat on</FieldLegend>
                {props.triggers.map((trigger) => (
                  <Field key={trigger.id} orientation="horizontal" className="gap-2.5">
                    <Checkbox
                      id={`trigger-${trigger.id}`}
                      aria-describedby={`description-${trigger.id}`}
                      disabled={save.isPending}
                      checked={triggers.some((each) => each.id === trigger.id)}
                      onCheckedChange={(on) =>
                        setTriggers((previous) =>
                          on
                            ? [
                                ...previous,
                                defaults.triggers.find((each) => each.id === trigger.id) ?? { id: trigger.id },
                              ]
                            : previous.filter((each) => each.id !== trigger.id),
                        )
                      }
                    />
                    <TriggerLabel trigger={trigger} />
                    <span className="sr-only" id={`description-${trigger.id}`}>
                      {trigger.description}
                    </span>
                  </Field>
                ))}
              </FieldSet>
            ) : null}
            {save.isError ? <FieldError>{errorMessage(save.error, "Couldn’t save. Try again.")}</FieldError> : null}
          </FieldGroup>
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" disabled={save.isPending} onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!spaceId || save.isPending}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : null}
              {props.mapping ? "Save" : `Link ${Channels.byId[props.install.provider].noun}`}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TriggerLabel(props: { trigger: ChannelTrigger }) {
  const trigger = props.trigger
  return (
    <FieldLabel
      htmlFor={`trigger-${trigger.id}`}
      className="min-h-9 cursor-pointer flex-wrap justify-between gap-x-2 gap-y-0 font-normal"
    >
      {trigger.id === "pull_request_ready" ? "Pull request ready for review" : trigger.title}
      {trigger.id === "release_published" ? (
        <span aria-hidden className="text-xs text-muted-foreground">
          Includes prereleases
        </span>
      ) : null}
      {trigger.id === "deployment_succeeded" ? (
        <span aria-hidden className="text-xs text-muted-foreground">
          All environments
        </span>
      ) : null}
    </FieldLabel>
  )
}

function FallbackSender(props: {
  spaceId: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const { client } = RouterContext.useRouterContext()
  const members = useQuery(Channels.membersOptions(client, props.spaceId))
  return (
    <Field>
      <FieldLabel>Run unknown senders as</FieldLabel>
      <Choice
        label="Run unknown senders as"
        value={props.value}
        options={[
          { value: "", label: "Nobody" },
          ...(members.data ?? []).flatMap((member) =>
            member.status === "active" ? [{ value: member.userId, label: member.name || member.email }] : [],
          ),
        ]}
        onChange={props.onChange}
        className="w-full"
        disabled={!props.spaceId || members.isPending || members.isError || props.disabled}
      />
      {members.isError ? (
        <FieldError>
          {errorMessage(members.error, "Couldn’t load space members.")}
          <Button variant="outline" size="sm" onClick={() => void members.refetch()}>
            Retry loading members
          </Button>
        </FieldError>
      ) : null}
    </Field>
  )
}
