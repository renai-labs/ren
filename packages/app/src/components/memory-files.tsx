import { useState } from "react"
import type { FileSystemAction } from "@ren/client"
import { Memory } from "@ren/schema/memory"
import { Button } from "@ren/ui/button"
import { Dialog, DialogTrigger } from "@ren/ui/dialog"
import { FieldError } from "@ren/ui/field"
import { FileIcon } from "@ren/ui/file-icon"
import { formatCount } from "@ren/ui/format"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@ren/ui/sheet"
import { IconPlus } from "@tabler/icons-react"
import { Link, useNavigate } from "@tanstack/react-router"
import { errorMessage, errorStatus, reportFailure } from "../lib/errors.js"
import { FolderSearch } from "../lib/folder-search.js"
import { RouterContext } from "../lib/router-context.js"
import { InputField } from "./action-form.js"
import { Breadcrumb } from "./breadcrumb.js"
import { FilePending, useFolder, type Scope } from "./file-table.js"
import { FormDialogContent } from "./form-dialog-content.js"
import { InstructionsField } from "./instructions-field.js"
import { PageActions } from "./page.js"

type MemoryProps = { scope: Scope; actions: readonly FileSystemAction[] }
const saveError = { onError: reportFailure("Couldn’t save the file") }

function MemoryFile({ scope, path, actions }: MemoryProps & { path: string }) {
  const query = RouterContext.useRead((api) => api.files.read, { ...scope, path })
  const write = RouterContext.useAction((api) => api.memory.write)
  if (!query.data) return <FilePending result={query} title="Could not open the file" />
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4">
      {path === Memory.root ? (
        <p className="text-sm text-muted-foreground">
          In every chat: each chat starts with the first {formatCount(Memory.injectedLength)} characters of this file.
        </p>
      ) : null}
      <InstructionsField
        label={path}
        value={query.data.content}
        placeholder="- One short fact per line"
        empty="This file is empty."
        readOnly={!actions.includes("write")}
        saving={write.isPending}
        onSave={(content) => write.mutateAsync({ spaceId: scope.spaceId, path, content }, saveError)}
      />
    </div>
  )
}

function NewMemoryFile(props: MemoryProps & { onOpen: (path: string) => void }) {
  const write = RouterContext.useAction((api) => api.memory.write)
  const [open, setOpen] = useState(false)
  if (!props.actions.includes("write")) return null
  const existing = write.isError && errorStatus(write.error) === 409 ? write.variables.path : undefined
  const clear = () => write.isError && write.reset()
  const show = (path: string) => {
    setOpen(false)
    props.onOpen(path)
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <PageActions>
        <DialogTrigger render={<Button className="[--button-open:var(--button-bg)]" />} onClick={clear}>
          <IconPlus data-icon="inline-start" />
          New file
        </DialogTrigger>
      </PageActions>
      <FormDialogContent
        title="New memory file"
        description="Agents read and keep these files. Use one file per topic."
        submit="Create file"
        pending={write.isPending}
        onSubmit={(_, read) => {
          const path = read("path")
          write.mutate(
            { spaceId: props.scope.spaceId, path, content: "", mode: "create" },
            { onSuccess: () => show(path) },
          )
        }}
      >
        <InputField
          label="Path"
          id="memory-path"
          name="path"
          required
          placeholder="people/ana.md"
          aria-invalid={write.isError}
          onValueChange={clear}
        >
          {write.isError ? (
            <FieldError className="flex items-center gap-2">
              {errorMessage(write.error)}
              {existing ? (
                <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => show(existing)}>
                  Open it
                </Button>
              ) : null}
            </FieldError>
          ) : null}
        </InputField>
      </FormDialogContent>
    </Dialog>
  )
}

export function MemoryFiles(props: { spaceId?: string | undefined; folder: string; file: string | undefined }) {
  const navigate = useNavigate()
  const scope: Scope = { source: "memory", ...(props.spaceId && { spaceId: props.spaceId }) }
  const { toolbar, files, listed } = useFolder({ scope, folder: props.folder })
  const memory = { scope, actions: listed.data?.actions ?? [] }
  const show = (file: string | undefined, folder?: string) =>
    void navigate({ to: ".", search: FolderSearch.at(file, folder) })
  return (
    <>
      {toolbar}
      <NewMemoryFile {...memory} onOpen={show} />
      <Breadcrumb.Path
        root="Memory"
        folder={props.folder}
        link={(search, anchor) => <Link to="." search={{ folder: search.folder }} {...anchor} />}
      />
      {files}
      {props.file ? (
        <Sheet open onOpenChange={(open) => !open && show(undefined, props.folder)}>
          <SheetContent className="data-[side=right]:sm:max-w-3xl">
            <SheetHeader>
              <SheetTitle className="flex min-w-0 items-center gap-2 pr-8">
                <FileIcon name={props.file} />
                <span className="truncate">{props.file}</span>
              </SheetTitle>
              <SheetDescription className="sr-only">Read and edit {props.file}</SheetDescription>
            </SheetHeader>
            <MemoryFile {...memory} path={props.file} />
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  )
}
