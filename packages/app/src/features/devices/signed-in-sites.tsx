import { DeviceBrowsers } from "@ren/schema/device-browsers"

export function SignedInSites(props: { readonly space: string; readonly browsers: ReadonlyArray<string> }) {
  // oxlint-disable-next-line ren/no-comments -- The names are from the last connection of the device, so another browser can be there now.
  const browser =
    props.browsers.length > 0 ? `browsers such as ${DeviceBrowsers.phrase(props.browsers)}` : "your browser"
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
