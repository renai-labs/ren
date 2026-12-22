import { useState } from "react"

export const revealOnHover =
  "transition-opacity duration-150 ease-out motion-reduce:transition-none pointer-fine:opacity-0 pointer-fine:group-focus-within/message:opacity-100 pointer-fine:group-hover/message:opacity-100"

export const messageAction = { variant: "ghost", size: "sm", className: "text-muted-foreground" } as const

export function useDisclosure(reveal = false) {
  const [state, setState] = useState({ reveal, open: reveal })
  if (reveal !== state.reveal) setState({ reveal, open: reveal || state.open })
  const onClick = () => setState((current) => ({ reveal, open: !current.open }))
  return { open: state.open, trigger: { "aria-expanded": state.open, onClick } }
}
