import { DeviceBrowsers } from "@ren/schema/device-browsers"

export function SignedInSites(props: { readonly space: string; readonly browsers: ReadonlyArray<string> }) {
  const browser = DeviceBrowsers.phrase(props.browsers)
  return (
    <>
      <li>
        People in {props.space} can use sites you’re signed in to in {browser}.
      </li>
      <li>
        To keep them out of your own sites, make a separate browser profile. Add the browse extension there, and remove
        it from your everyday profile.
      </li>
    </>
  )
}
