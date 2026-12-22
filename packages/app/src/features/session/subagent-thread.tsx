import type { Session } from "@ren/schema/session"
import { OpenPanel } from "./open-panel.js"
import { Transcript } from "./transcript.js"
import { useSubagentChat } from "./use-chat.js"
import type { Person } from "./user-message.js"

const nobody: ReadonlyMap<string, Person> = new Map()

export function SubagentThread(props: { root: Session.ID; child: Session.ID; onOpenChild: (id: Session.ID) => void }) {
  const chat = useSubagentChat(props.root, props.child)
  return (
    <OpenPanel value={undefined}>
      <Transcript
        key={props.child}
        {...chat}
        people={nobody}
        onOpenChild={props.onOpenChild}
        empty="This subagent hasn’t posted anything yet."
      />
    </OpenPanel>
  )
}
