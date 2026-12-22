import type { ReactNode } from "react"

export const property = (icon: ReactNode, label: string) => (
  <p data-property="">
    {icon}
    {label}
  </p>
)
