import { NumberFormat } from "@ren/util/number-format"
export const initial = (name: string) => /^./su.exec(name)?.[0].toUpperCase() ?? ""
export const initials = (name: string) => name.trim().split(/\s+/u, 2).map(initial).join("")

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

export type Role = "owner" | "admin" | "member"

export const roleLabel: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member" }

export const isRole = (value: string): value is Role => Object.hasOwn(roleLabel, value)

export const formText = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === "string" ? value : ""
}

export const formatMicroUsd = NumberFormat.microUsd

export const formatPerMillion = (value: number) => {
  if (value > 0 && value < 0.01) return "<$0.01"
  return `$${value < 10 ? value.toFixed(2).replace(/\.?0+$/u, "") : Math.round(value)}`
}
