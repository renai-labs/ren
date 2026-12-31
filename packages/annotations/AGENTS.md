# @ren/annotations

- Imports nothing from Ren. Lint enforces it. The app that embeds a page owns chats, storage and permissions.
- `src/page-main.ts` and what it imports run inside someone else's app. Import only types from `target.ts` and `protocol.ts` there, never `effect`. Never throw into the app, never change its elements, and leave nothing behind when nothing is drawn. `react-grab/primitives` is the only selection library.
- `src/generated/page-script.ts` is that code as one string. After a change, run `bun run generate`. A server puts it in the page as the first classic script, with `data-host-origin` set to the exact origin of the embedding app.
- `src/host.ts` is the only module that listens to the page. It checks the window, the origin and the schema of each message. Add a message to `protocol.ts`, and a message to the page also to `host-message.ts`.
- `src/identity.ts` and `src/resolve.ts` decide which element a target means. A wrong element is worse than none: when the evidence is not unique, answer `ambiguous` or `missing`. A selector or source file never decides alone.
- No message holds a field's value, a query value, a fragment or a pointer position. `react-grab` can put an `href` in a selector, so `page.ts` drops selectors with other attributes.
- The browser tests need Chromium and run with `REN_SLOW=1 bun run test:all`.
