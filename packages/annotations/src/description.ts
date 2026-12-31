export * as Description from "./description.js"

const words: Readonly<Record<string, string>> = {
  banner: "Header",
  columnheader: "Column heading",
  combobox: "Dropdown",
  complementary: "Sidebar",
  contentinfo: "Footer",
  img: "Image",
  listbox: "Dropdown",
  listitem: "List item",
  menuitem: "Menu item",
  progressbar: "Progress bar",
  radio: "Radio button",
  region: "Section",
  searchbox: "Search field",
  spinbutton: "Number field",
  tabpanel: "Tab panel",
  textbox: "Field",
}

const ofRole = (role: string) => words[role] ?? `${role.slice(0, 1).toUpperCase()}${role.slice(1)}`

export const describe = (target: {
  readonly role: string
  readonly label: string
  readonly parent?: { readonly label: string }
}) => {
  const element = target.label === "" ? ofRole(target.role) : `${ofRole(target.role)}, ${target.label}`
  if (!target.parent || target.parent.label === target.label) return element
  return `${element} · ${target.parent.label}`
}
