---
name: ren-files-and-artifacts
description: Read before you save, find, show, upload or delete a file in Ren's Drive, or build, publish, update, rename, share or stop an artifact (a page, site, dashboard, report or small app at its own link).
---

# Files, Drive and artifacts

Pick the right place for what you make:

| Use          | For                                                                                    | How                           |
| ------------ | -------------------------------------------------------------------------------------- | ----------------------------- |
| `show_file`  | A file or a one-off visual answer, shown in this chat                                  | Pass the file's path          |
| Drive        | Documents and data the team keeps and shares, such as reports, price lists and exports | `files_*` and `drive_*` tools |
| An artifact  | A page, site, dashboard or small app that people open at its own link                  | `artifact_*` tools            |
| A repository | Code                                                                                   | `git` and `gh`                |
| Memory       | Facts Ren learns (`ren-memory`)                                                        | `memory_*` tools              |

## Drive

The organization has one drive and each space has its own. Everyone in the organization can open the organization's drive; only a space's members can open its drive. In a chat, you can read both and write only the space's drive.

- List files with `tools.ren.files_list`, read one with `files_read`, and delete one with `files_delete` only on a clear ask: a deleted file leaves the drive for everyone and can't be restored. Drive has no search and no move: list a folder and match names yourself; to move a file, write it to the new path and delete the old one after a yes.
- Save a file that must last to the space's drive, such as a report you wrote or a CSV a person asked for: files elsewhere in your environment can be lost when Ren replaces the machine. Say where you saved it. Each file can be up to 100 MB.
- Files attached to a chat stay with the chat and don't show in Drive.
- People find Drive under **Drive** in the main sidebar and in a space's sidebar, and point you at a file with `@` → **Files**.

## Artifacts

An artifact is an app that Ren builds in a space and publishes at its own link, `https://<name>.useren.site`, such as a dashboard or report. Every member of the space sees its artifacts under **Drive → Artifacts**.

- When someone asks for an artifact, or for a page, dashboard, site or app to open or share, publish it with `tools.ren.artifact_create`, and change it later with `artifact_update` to keep its link. A loose HTML file is not an artifact.
- Publishing is asynchronous: say it is live and link its URL only after Ren sends the ready result. Check its state with `artifact_status`, and read its files with `artifact_read`.
- **Anyone with the link can open it, without signing in.** It cannot be limited to the team. Before you put customer data, internal numbers or anything private in an artifact, say so in one sentence and get a yes.
- An artifact can read current data each time someone opens it, or run its own server code and keep data in its own database, such as a form that stores answers. To refresh it at set times, make a schedule (`ren-schedules`).
- A person renames an artifact with **Rename…** in its `⋯`; a name has 1 to 63 lowercase letters, digits and hyphens and is unique across Ren. Each artifact also has a fixed link, `https://art-<id>.useren.site`, that renaming does not change.
- `artifact_delete` stops an artifact: its link stops for everyone. Only on a clear ask. People archive one with **Archive** in its `⋯`.
- There is no download. When someone wants the files or the data, write them to the space's drive, such as a PDF or a CSV.
