import type { DevicePairingRequest } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState, type ReactNode } from "react"
import { IconBrowser, IconKey, IconTerminal2 } from "@tabler/icons-react"
import { Button, buttonVariants } from "@ren/ui/button"
import { Checkbox } from "@ren/ui/checkbox"
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Spinner } from "@ren/ui/spinner"
import { Switch } from "@ren/ui/switch"
import { AuthLayout, FormError } from "../../components/auth-layout.js"
import { AuthSkeleton } from "../../components/auth-skeleton.js"
import { DevicePairing } from "../../lib/device-pairing.js"
import { errorMessage, errorStatus } from "../../lib/errors.js"
import { formText } from "../../lib/format.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"
import { Platform } from "../../platform/platform.js"
import { command, switches, systemName, warnings } from "./system.js"

function EnterCode(props: { onCode: (code: string) => void }) {
  const [error, setError] = useState("")
  return (
    <AuthLayout title="Connect a device" description={`Run ${command} on that computer.`} legal={false}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          const code = DevicePairing.parse(formText(new FormData(event.currentTarget), "code"))
          if (code) props.onCode(code)
          else setError("Enter the code as your terminal shows it, such as KTRW-2948.")
        }}
      >
        <Field data-invalid={error !== "" || undefined}>
          <FieldLabel htmlFor="device-code">Code in the terminal</FieldLabel>
          <Input
            id="device-code"
            name="code"
            autoComplete="off"
            placeholder="KTRW-2948"
            className="h-10 bg-card font-mono uppercase"
            aria-invalid={error !== "" || undefined}
            aria-describedby={error ? "device-code-error" : undefined}
            onChange={() => setError("")}
          />
          {error ? <FieldError id="device-code-error">{error}</FieldError> : null}
        </Field>
        <Button type="submit">Continue</Button>
      </form>
    </AuthLayout>
  )
}

function Outcome(props: { title: string; description: string; children?: ReactNode }) {
  return (
    <AuthLayout title={props.title} description={props.description} legal={false}>
      {props.children}
    </AuthLayout>
  )
}

function CodeIsOver(props: { onRetry: () => void }) {
  return (
    <Outcome title="This code no longer works" description={`Run ${command} again for a new one.`}>
      <Button onClick={props.onRetry}>Enter a code</Button>
    </Outcome>
  )
}

function Approval(props: { request: DevicePairingRequest; onRetry: () => void; onDone: () => void }) {
  const { api } = RouterContext.useRouterContext()
  const organization = useMe().organization
  const approve = useMutation(api.devicePairing.approve.mutationOptions())
  const deny = useMutation(api.devicePairing.deny.mutationOptions())
  const [ticked, setTicked] = useState(false)
  const [chosen, setChosen] = useState({ keepsCheckpoints: true, letsAgentsMove: true })
  const request = props.request
  const pending = approve.isPending || deny.isPending
  if (approve.isSuccess)
    return (
      <Outcome title={`${request.name} is approved`} description="Go back to its terminal to finish.">
        <Link to="/settings/machines/$deviceId" params={{ deviceId: approve.data.id }} className={buttonVariants()}>
          Choose spaces
        </Link>
      </Outcome>
    )
  if (deny.isSuccess)
    return <Outcome title={`${request.name} was denied`} description="It is not connected. You can close this tab." />
  const failure = approve.error ?? deny.error
  if (failure && errorStatus(failure) === 404) return <CodeIsOver onRetry={props.onRetry} />
  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-background px-6 py-12">
      <div className="flex w-full max-w-100 flex-col gap-6 text-sm">
        <div className="flex flex-col">
          <h1 className="text-xl/7 font-medium tracking-tight break-words">Connect “{request.name}”</h1>
          <p className="text-xl/7 tracking-tight text-muted-foreground">
            {systemName[request.os]}, for {organization.name}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <p className="rounded-xl border bg-card py-3 text-center font-mono text-xl tracking-widest">{request.code}</p>
          <p className="text-muted-foreground">
            Check that your terminal shows the same code. Never approve a code that someone sent you.
            {request.address ? ` This request comes from the network address ${request.address}.` : null}
          </p>
        </div>
        <ul className="flex flex-col gap-3 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
          <li className="flex gap-3">
            <IconTerminal2 />
            {warnings.commands}
          </li>
          <li className="flex gap-3">
            <IconBrowser />
            {warnings.logins}
          </li>
          <li className="flex gap-3">
            <IconKey />
            {warnings.secrets}
          </li>
        </ul>
        <div className="flex flex-col gap-4">
          {switches.map((each) => (
            <Field key={each.key} orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={each.key}>{each.title}</FieldLabel>
                <FieldDescription>{each.description}</FieldDescription>
              </FieldContent>
              <Switch
                id={each.key}
                checked={chosen[each.key]}
                disabled={pending}
                onCheckedChange={(checked) => setChosen({ ...chosen, [each.key]: checked })}
              />
            </Field>
          ))}
        </div>
        <Field orientation="horizontal" className="items-start">
          <Checkbox id="own-computer" checked={ticked} disabled={pending} onCheckedChange={setTicked} />
          <FieldLabel htmlFor="own-computer" className="font-normal">
            This code is on a computer that I am setting up right now
          </FieldLabel>
        </Field>
        <FormError>{failure ? errorMessage(failure) : null}</FormError>
        <div className="flex flex-col gap-2">
          <Button
            disabled={!ticked || pending}
            onClick={() =>
              approve.mutate(
                { id: request.id, isOwnComputer: true, organizationId: organization.id, ...chosen },
                { onSuccess: props.onDone },
              )
            }
          >
            {approve.isPending ? <Spinner data-icon="inline-start" /> : null}
            Approve
          </Button>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => deny.mutate({ id: request.id }, { onSuccess: props.onDone })}
          >
            {deny.isPending ? <Spinner data-icon="inline-start" /> : null}
            Deny
          </Button>
        </div>
      </div>
    </main>
  )
}

function FindRequest(props: { code: string; onRetry: () => void; onDone: () => void }) {
  const { client } = RouterContext.useRouterContext()
  const found = useQuery(DevicePairing.options(client, props.code))
  if (found.isPending) return <AuthSkeleton title="Connect a device" fields={[]} action="Approve" />
  if (found.isSuccess) return <Approval request={found.data} onRetry={props.onRetry} onDone={props.onDone} />
  if (errorStatus(found.error) === 404) return <CodeIsOver onRetry={props.onRetry} />
  return (
    <Outcome title="Couldn’t check this code" description={errorMessage(found.error)}>
      <Button onClick={props.onRetry}>Enter a code</Button>
    </Outcome>
  )
}

export function ApproveDevicePage() {
  const platform = Platform.usePlatform()
  const [code, setCode] = useState(() => DevicePairing.remembered(platform))
  const forget = () => DevicePairing.forget(platform)
  if (!code) return <EnterCode onCode={setCode} />
  return (
    <FindRequest
      key={code}
      code={code}
      onDone={forget}
      onRetry={() => {
        forget()
        setCode(undefined)
      }}
    />
  )
}
