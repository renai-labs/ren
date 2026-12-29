export * as Entrypoints from "./entrypoints.js"

// oxlint-disable-next-line ren/no-comments -- The file each process of a machine starts from, inside its unpacked bundle. start.js is in the machine's image and runs these paths in a bundle that can be older or newer than the image, so a path stays when its source moves.
export const brain = "packages/cell/src/bun.ts"

export const executor = "packages/executor/src/main.ts"
