---
name: paper
description: Use for Ren web UI work in Paper, including editing screens, designing new flows, resolving components and tokens to React and CSS, and comparing Paper with the running app.
---

# Ren web UI in Paper

## Prefer remote MCP

Try Paper’s hosted MCP server at `https://mcp.paper.design` first. If the remote tools are unavailable or the connection fails, use Paper Desktop’s local MCP at `http://127.0.0.1:29979/mcp` when available. Follow an explicit user preference for either connection.

When switching connections, confirm the target file ID with `get_basic_info` before editing. If a write timed out, check whether it took effect before retrying. If neither connection works, report the blocker, continue independent work within scope and identify pending Paper edits or checks.

Open [Ren · Start here](https://app.paper.design/file/01MADWXW1DK0TRPE0HA3T1WHXJ/Pa1) for the screen index and [Foundations](https://app.paper.design/file/01MADWXW1DK0TRPE0HA3T1WHXJ/Pa2) for shared patterns. This guide covers the web app, including narrow web layouts. The native app has its own UI.

Paper shows editable examples with fictional data. Ren owns behavior, accessibility, the public React API and the live theme. Paper links identify implementations. Changes do not sync automatically. For design work, edit Paper. For implementation work, follow [app conventions](../../../packages/app/AGENTS.md), [UI conventions](../../../packages/ui/AGENTS.md) and [variants](../../../packages/ui/VARIANTS.md). Change both surfaces when the request covers both.

## Find the implementation in Paper

Use file ID `01MADWXW1DK0TRPE0HA3T1WHXJ` for the linked Ren file. For a specific copy, resolve its own file and definition IDs. Keep the requested scope clear when moving between design and code.

1. Call `get_basic_info` with `fileId` to look up a definition by name. For a placed instance use `get_node_info` and read `instanceOf.id` and `instanceOf.props`. If you selected a rendered child, inspect its parent or owning component. The instance ID targets local edits. The definition ID targets shared edits.
2. Call `get_jsx_component` with `fileId` and `componentId`. For a linked definition, use the returned `link.filePath`, `link.exportName` and optional `link.importSource`. For a composition, the `// Ren owner` comment names the public entry point that renders this state. A private child may have no independent export.
3. Read `// Ren example` for a caller and `// Ren usage` for prop and state translations. Paths start at the repo root. Slot descriptions live on the JSX prop types. A slot can become React children, a prop, data or a parent-controlled part. Check the current source and example before implementing. Follow named imports from `@ren/ui/<module>`, relative app imports with `.js` extensions and feature boundaries.
4. Call `get_tokens` with `fileId` and a `namePattern` such as `--color-light-ui-panel`. Read the token's description for its mapping kind, CSS variable or recipe, and source file. Use the semantic token and check the active theme.

For React implementation, slot and state examples, or theme decisions, read [React and theme reference](references/implementation.md).

## Edit an existing screen

1. Match the route, theme, viewport and state in the index. Inspect the current screen in [local Ren](http://localhost:5173/). Read the route under `packages/app/src/routes`, its feature and the relevant call site. Save a before image for comparison.
2. Use Paper MCP `get_basic_info` for the file and page, then `get_tree_summary` and `get_jsx` on the artboard. Read `get_node_info` on the instance and `get_jsx_component` on its definition. Compare supplied props and slot contents with the definition defaults.
3. For a value or variant, call `update_props` on the instance. For composed content, target the instance with `write_jsx`, the declared `slot` and mode `replace` or `insert-children`. Preserve siblings, intentional overrides and default content that should follow the parent. Use the definition's slot type to distinguish a single element from a list.
4. A supplied slot replaces the default. An override can mask a prop. If an edit has no visible effect, inspect the rendered layer and parent before using `reset_overrides` on the specific layer. Replacing an entire instance loses its ID and overrides. Several imported frames use absolute positioning. Check child bounds after changing copy or dimensions.
5. For a shared change, first use `find_nodes` with `componentId` and inspect direct and nested uses. Read the relevant Paper guide under `components/creating` or `components/breaking-changes`. Preserve the definition ID and stable layer IDs. Migrate callers when a prop or slot changes. Recheck the affected screens across themes.

**Example — change an app listing action.** Find the AppSummary instance in Apps. Replace only its `actions` slot with a Button instance. Preserve `media` and `summary`. In [AppRow](../../../packages/app/src/components/app-list.tsx) this becomes the singular `action` prop. The [catalog caller](../../../packages/app/src/features/apps/use-catalog.tsx) supplies the handler and current state. The name and caption come from app data.

## Build a new screen

1. Choose the nearest sibling route and duplicate a representative artboard on its feature page. Give it a unique number and state name, leave space between boards and update the Start here index when the page or flow changes. Keep the existing navigation, example workspace and viewport.
2. For an authenticated workspace retain Sidebar and Workspace. In code [AppShell](../../../packages/app/src/components/app-shell.tsx) supplies the sidebar provider, sidebar and inset. The route supplies the page body. For account flows use AuthLayout instead. Check [page layouts](../../../packages/app/src/lib/page-layout.ts) for the matching width and header.
3. Compose the body from existing instances. Check `get_jsx_component` for defaults and import Paper instances as `paper:components/<componentId>` in Paper JSX. Keep a repeated pattern in a shared definition, expose changing values as props and replaceable regions as slots. Use meaningful layer names. Reserve local layers for unique content and geometry.
4. Show representative data and the states the workflow can reach. Include loading, empty, populated, error and recovery as appropriate. For controls consider disabled, focused, invalid, saving and success. Include relevant overlays, selection, long text, permissions and narrow layouts. Keep unimplemented proposals distinguishable from current behavior.
5. In React, compose feature sections from the route. Keep URL state, queries, mutations, focus management, keyboard behavior and accessible names in the existing app patterns. Replace design fixtures with real data. Follow the package instructions for implementation and checks.

**Example — add a settings screen.** Start from Preferences. Keep the settings sidebar and page heading. Put SettingRow instances in SettingsGroup. Fill each row's `content` and `actions` slots. The React hierarchy is Page → Rows → Row, with title and description props and the control as children. For a saved boolean use SwitchRow with a preference. For a choice use the exported `choice` helper. See [Preferences](../../../packages/app/src/features/account/preferences-page.tsx) and [preference rows](../../../packages/app/src/components/preference-rows.tsx). Include a disabled or pending example where meaningful.

## Verify and maintain the mapping

Compare Paper `get_screenshot` with the same route, state, theme and viewport on localhost. Check the alternate theme, narrow layout, text wrapping, icons, borders, shadows and content overflow. Verify interaction in the app. Report which states were compared and any intentional differences. Finish with `finish_working_on_nodes`.

Keep mappings next to the design. When changing a definition, preserve the source comments, prop descriptions and element `$id` values. Update the affected notes with the design. For a new definition, follow the existing pattern.

- Verify the export and a real caller before using `set_component_link`. Read the full link before replacing it. Preserve applicable fields and omit the commit for uncommitted source files. For a composite state, write `// Ren owner <export> from <repo path>` above the exported function instead.
- For either kind, record `// Ren example <caller path>` and `// Ren usage <translation>` above the function. Describe each slot with a JSDoc comment immediately before its prop declaration in the type, including `children` where applicable. Read the saved definition back and check the mappings and IDs.
- Verify token sources and both modes before updating descriptions via `set_tokens`. Follow the format `Light · --ui-panel · packages/ui/src/styles/index.css`. Use Derived for a recipe and Sample for a measurement. Paper-only changes do not regenerate Ren. Follow the root generation instructions for changes to Ren's design-token sources.
