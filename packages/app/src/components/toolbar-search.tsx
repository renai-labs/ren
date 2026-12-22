import { useDeferredValue, useState } from "react"
import { IconX } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { InputGroupAddon, InputGroupButton } from "@ren/ui/input-group"
import { Picker } from "./picker.js"

export function ClearFilters(props: { message: string; label?: string; onClear: () => void }) {
  return (
    <span className="flex flex-col items-center gap-2">
      {props.message}
      <Button variant="outline" size="sm" onClick={props.onClear}>
        {props.label ?? "Clear filters"}
      </Button>
    </span>
  )
}

export function useToolbarSearch(label: string) {
  const [query, setQuery] = useState("")
  return {
    query: useDeferredValue(query),
    setQuery,
    toolbar: <ToolbarSearch label={label} value={query} onChange={setQuery} />,
  }
}

export function ToolbarSearch(props: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Picker.SearchField
      {...props}
      data-toolbar-search={props.value ? "active" : ""}
      groupClassName="w-56"
      type="search"
      title={props.label}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return
        if (props.value) props.onChange("")
        else event.currentTarget.blur()
      }}
      className="h-full pl-1 text-ellipsis [&::-webkit-search-cancel-button]:appearance-none"
    >
      <InputGroupAddon align="inline-end" className={props.value ? undefined : "invisible"}>
        <InputGroupButton
          size="icon-xs"
          aria-label="Clear search"
          onClick={() => props.onChange("")}
          className="size-4 rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground"
        >
          <IconX />
        </InputGroupButton>
      </InputGroupAddon>
    </Picker.SearchField>
  )
}
