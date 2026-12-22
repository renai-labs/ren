import { Channels } from "../lib/channels.js"

export function ChannelMark(props: { provider: Channels.Provider; className?: string | undefined }) {
  const Mark = Channels.byId[props.provider].Mark
  return <Mark className={props.className} />
}
