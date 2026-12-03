# The component workbench

A dev-only review surface for the whole web app: every primitive, component, dialog, sheet and page, on a canvas, with a
panel that changes its state. It exists so the team can judge a UI change before it merges, in states that are hard to
reach by hand (loading, failed, empty, a thousand rows, a member who lacks access, a title that does not fit).

Run the app's dev server and open **http://localhost:5173/__dev__/**. Nothing here is part of a build: Vite serves this
folder only in `vite` (serve) mode, and the product's stylesheet excludes it (`src/main.css`).

- **Sidebar**: every component, grouped. Type to filter.
- **Canvas**: one live component. Click it to select it; drag a handle to resize its container (double-click to reset).
  Drag the background or hold Space to pan, Ctrl/⌘+scroll to zoom, Shift+1 to fit, 0 for 100%, `[` `]` for the previous
  and next component, `\` to hide the panels.
- **Control panel**: the selected component's props, state, data, account, content, quantity, forced hover/focus/pressed,
  size, theme and interface size. Each change applies in place. A review verdict and a note are kept per component.
- **Coverage** lists every product `.tsx` file and the story that covers it. **Sweep** opens every option of every
  control once and lists crashes, console errors and requests with no mock data. **Review** collects the verdicts.

## How it is built

```
__dev__/
  index.html              the workbench page (sidebar, canvas, panel); never loads the app's styles
  stage/index.html        the stage: the frame on the canvas, where the product actually renders
  vite-plugin.ts          dev-server endpoints, and keeps a story edit from reloading every open stage
  src/chrome/             the workbench UI
  src/stage/              mounts a story inside the real app (router, query client, theme, mock platform)
  src/kit/                what a story imports: story(), control, mock API helpers, samples, play
  src/fixtures/recorded/  API responses recorded from a seeded local instance, one file per resource
  src/stories/<folder>/   the stories, `*.story.tsx`
```

The stage is loaded once and driven by messages, so opening another component or changing a control never reloads it.
A story renders inside the real `App` with a real router and query client; only the host (`Platform`) is replaced, by one
whose `fetch` answers from fixtures and whose storage is in memory. The stage's clock starts at the moment the fixtures
were recorded (`stage/clock.ts`), so dates and date-ranged requests stay stable.

## Writing a story

A story is one component (or one page) and the controls that change it. It always renders the **real** component,
imported from the product; never a copy of its markup.

```tsx
import { Badge } from "@ren/ui/badge"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Badge",
  section: "Primitives",
  description: "A short status or count next to a title or in a table cell.",
  source: ["packages/ui/src/components/badge.tsx"],
  dropped: "Data and Account (it has no data).",
  controls: {
    variant: control.select("Variant", ["default", "secondary", "outline", "destructive"]),
    label: control.text("Label", "Beta"),
  },
  render: (ctx) => <Badge variant={ctx.get("variant")}>{ctx.text("label")}</Badge>,
})
```

A file may export several stories (`export const Group = story({...})`); the default export gets the file's id.

### What kind of story

| It is…                                                              | Write                                            | Size                                            |
| ------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------- |
| A part that wraps its content (button, badge, chip, picker trigger) | `render`                                         | default: hugs its content                       |
| A part that fills its parent (table, form, card, list, panel)       | `render`, `width: 720` (its width in production) | the reviewer resizes it                         |
| Placed against the viewport (dialog, sheet, palette, toast)         | `render`, `overlay: true`, `width`, `height`     | a frame of that size                            |
| A page                                                              | `route: () => "/tasks"`                          | 1440×900 frame, the whole app with the mock API |

### Controls

Each control is one axis the reviewer can move. Name options the way the product talks.

| Control                                           | Panel group | Use for                                                                                                                     |
| ------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| `control.select`, `boolean`, `text`, `number`     | Props       | the component's own props                                                                                                   |
| `control.state([...])`                            | State       | UI state: closed/open, idle/saving/failed, selected, editing, dragging                                                      |
| `control.data([...])`                             | Data        | loading, empty, loaded, failed, offline, not found                                                                          |
| `control.account([...])`                          | Account     | who is looking: admin, member, guest, signed out                                                                            |
| `control.feature(label, [...])`                   | Feature     | flags, plans, connections (connected / not connected / expired)                                                             |
| `control.text(label, value)`                      | Content     | any text. The panel adds the length and shape presets (empty, word, sentences, unbreakable, URL, emoji, right-to-left, CJK) |
| `control.quantity(label, value, [0, 1, 12, 500])` | Quantity    | how many rows, items, files, members                                                                                        |

Every control takes `{ group, help, when }` to move it to another heading, explain it, or show it only for some values of
another control (`when: { kind: ["people"] }`). Hover, focus and pressed, container width, theme and interface size are
in the panel for every story; do not add controls for them.

Two rules from the skills this follows:

- **States are only the branches the code can reach.** Read the component and list what changes what renders: each
  prop, each `if`, each query's pending/empty/error branch, each permission check, each thing it can open. A state the
  design implies but the code does not have is not built: say so in `dropped`.
- **Mark what breaks.** If an option shows a visible break, put it in that option's `note`. If the break needs a
  combination (a long label in a narrow container), add a preset with `values`, `width` and `note`. Both show in the
  panel with an amber dot.

```tsx
presets: [
  { label: "Long label, narrow", values: { label: text.sentences }, width: 320, note: "Runs past its container." },
]
```

If the component throws to its route in some state (a failed load with no error state of its own), mark the option
`throws: true`: the stage then shows what the app shows, the route's error screen, and the sweep does not call it a crash.

### `ctx`

`ctx.get("variant")`, `ctx.text("label")`, `ctx.number("count")`, `ctx.on("flag")`, `ctx.is("data", "loading", "failed")`,
`ctx.values`, `ctx.theme`.

### Data

Requests go to a mock API. With no handler, a request is answered from `src/fixtures/recorded/` (exact match, then the
closest query, then the same path with another id). Override per state with `api`:

```tsx
import { after, fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { many, paged } from "../../kit/samples.js"

api: (ctx) => ({
  "GET /tasks": ctx.is("data", "loading")
    ? pending                                        // never answers: the loading state holds still
    : ctx.is("data", "failed")
      ? fail(500, "Tasks are unavailable.")          // or fail("ForbiddenError", "…"), fail("NotFoundError", "…")
      : ctx.is("data", "offline")
        ? offline
        : async (request: MockRequest) => {
            const body = await recorded<{ items: Task[] }>("GET /tasks")
            return paged(request, body, many(body.items, ctx.number("count")))
          },
  "POST /tasks": () => after(800, { id: "tsk_…" }),   // a submit that shows its busy state for a moment
}),
```

- Keys are `"METHOD /path"`, with `:params`, `*` and `?query=value`. The first matching key wins.
- A value is a handler, a `Response`, `pending`, or plain data (sent as 200 JSON).
- `paged(request, body, items)` cuts a list to the page asked for. The app pages through a list until it has `total`
  items, so a handler that answers every page with everything shows each item several times.
- `many(items, count)` repeats a list with fresh ids all the way down.
- A `Response` value (`fail(...)`) may answer several requests; the mock clones it each time.
- `sse(frames)` answers a `text/event-stream` request. `account.member`, `account.signedOut` and
  `account.noOrganization` (`kit/account.ts`) are the account states every story shares.
- For a component that takes data as props, read a recording in render: `useRecorded<Body>("GET /tasks")` (`kit/data.ts`).
- `storage: (ctx) => ({ "tasks.display.v1": {...} })` sets preferences (keys without the `ren.` prefix).
- `platform: (ctx) => ({ notificationPermission: () => "denied" })` changes the host.
- `at: "/spaces/spc_…/tasks"` puts the router on a route, for a component that reads route params or search.

**Recording a fixture.** With the local API running and your browser signed in, open the story alone with `&live=1`
(the panel's "Open alone" link, then add it). Any read with no fixture is fetched from the real API once and saved by
the dev server, with tokens scrubbed. Writes never reach the API. Check the file before committing it.

### Opening things

`play` runs after each mount, to open a menu, type in a field or press a button. Keep it short; it is not a test.

```tsx
play: async (ctx, play) => {
  if (ctx.is("state", "closed")) return
  await play.click("[data-slot=popover-trigger]")          // a CSS selector, or text=Exact label
  if (ctx.is("state", "no-match")) await play.type("zzzz", "[data-slot=command-input]")
},
```

If `play` cannot find its target, the story reports a console error, and the sweep lists it. The sweep waits for
`play` to finish before it judges a state.

## Checks

- **Coverage** (`?view=coverage`) lists `.tsx` files in `packages/app/src` and `packages/ui/src`. Link each visual file from a story's `source`. For a nonvisual file, give the reason in `kit/coverage-ignore.ts`.
- A file link does not prove component parity. Check that the sidebar opens the component on its own and that each state control reaches the intended UI.
- **Sweep** (`?view=sweep&c=<story id or folder>`) checks for runtime errors. Also check the result of each interaction, such as a visible error message or a disabled Save button.
- Lint, type-check and knip skip this folder (`oxlint.config.ts`, `packages/app/tsconfig.json`, `knip.json`): stories
  break product rules on purpose (raw fixtures, effects, DOM queries). Write them as if they were type-checked anyway.

## Rules

- A class used only in a story is generated once Tailwind rescans, which a second save of any story triggers. If a
  new file's class does not apply at first, save it again.

- Stories never change product code to make themselves possible. If a component cannot be reached, cover it through
  the smallest parent that renders it.
- One top-level folder under `src/stories` per area. Editing a story reloads only the stages showing that folder.
- No secrets, real names or real customer data in fixtures.
