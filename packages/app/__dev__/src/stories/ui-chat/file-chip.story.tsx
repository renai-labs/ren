import { FileChip } from "@ren/ui/file-chip"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "File chip",
  section: "Files and code",
  description:
    "A file path in a chat as a dotted-underlined mono chip: a click opens the file, a right click offers Copy path and Open in Files, and a tooltip shows the whole path. The chat's workspace file chip (features/session/file-chip.tsx) wraps it with the panel and clipboard it has.",
  source: ["packages/ui/src/components/file-chip.tsx"],
  dropped:
    "Data and Account: the caller decides what the chip can do; the Can open and Can copy options are those branches.",
  width: 560,
  controls: {
    open: control.boolean("Can open (Open in Files)", true),
    copy: control.boolean("Can copy (Copy path)", true, {
      help: "With neither action the chip is a disabled button with only its tooltip.",
    }),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "tooltip", label: "Tooltip with the whole path" },
        { value: "menu", label: "Right-click menu" },
      ],
      "rest",
    ),
    path: control.text("Path", "packages/app/src/features/session/slugify.ts"),
    label: control.text("Shown as", "slugify.ts", { help: "Empty: the whole path." }),
  },
  presets: [
    {
      label: "Disabled (no actions), right-click",
      values: { open: false, copy: false, state: "menu" },
    },
    { label: "Only Copy path, menu", values: { open: false, state: "menu" } },
    {
      label: "Long path tooltip",
      values: { path: `packages/${text.identifier}/${text.unbreakable}.ts`, state: "tooltip" },
      note: "The tooltip caps at 480px and breaks the path anywhere.",
    },
    {
      label: "Whole path as the label, narrow",
      values: { label: "", path: `packages/${text.identifier}/${text.unbreakable}.ts` },
      width: 320,
      note: "The chip is a button that does not wrap: a long path runs past the line.",
    },
    { label: "Right-to-left", values: { path: `docs/${shape.rtl}.md`, label: `${shape.rtl}.md` } },
  ],
  render: (ctx) => (
    <p className="text-base leading-[1.7]">
      I changed{" "}
      <FileChip
        path={ctx.text("path")}
        onOpen={ctx.on("open") ? () => undefined : undefined}
        onCopy={ctx.on("copy") ? () => undefined : undefined}
      >
        {ctx.text("label") || ctx.text("path")}
      </FileChip>{" "}
      and its tests.
    </p>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "rest")) return
    const chip = await play.find("[data-slot=file-chip]")
    if (ctx.is("state", "tooltip")) {
      await play.hover(chip)
      chip.focus()
      await play.wait(700)
      return
    }
    const box = chip.getBoundingClientRect()
    chip.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.left + 4, clientY: box.top + 4 }),
    )
    await play.wait(150)
  },
})
