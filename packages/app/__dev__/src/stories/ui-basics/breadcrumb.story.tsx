import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@ren/ui/breadcrumb"
import { Fragment } from "react"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const folders = ["Engineering", "Drive", "specs", "runtime", "2026", "drafts", "archive", "review"]

export default story({
  title: "Breadcrumb",
  section: "Primitives",
  description:
    "The trail of parents above a page or a file: the space crumb on space pages, the drive's folder path, the header's trail. Each level's label is a space, folder or file name.",
  source: ["packages/ui/src/components/breadcrumb.tsx"],
  dropped:
    "Data and Account (the caller passes the levels). A custom separator child: no caller passes one, and dark mode draws its own › in place of any icon. BreadcrumbEllipsis has no caller in the app today; it is a static glyph here.",
  width: 640,
  controls: {
    levels: control.quantity("Parent levels", 2, [0, 1, 2, 6, 12]),
    page: control.boolean("Current page (BreadcrumbPage)", true),
    collapse: control.boolean("Collapse the middle (BreadcrumbEllipsis)", false, {
      help: "Keeps the first and last parent and puts an ellipsis between them.",
    }),
    parent: control.text("First parent", "Engineering"),
    current: control.text("Current page", "Retry webhook deliveries that fail with a 5xx", {
      when: { page: [true] },
    }),
  },
  presets: [
    { label: "Space crumb", values: { levels: 1, page: false } },
    { label: "Deep folder, collapsed", values: { levels: 8, collapse: true, current: "deploy-checklist.md" } },
    {
      label: "Long page title, narrow",
      values: { current: text.sentences },
      width: 320,
      note: "Nothing truncates by itself: items shrink (min-w-0) but their text does not, so parents print over each other and the page title wraps. The drive adds truncate and shrink classes itself.",
    },
    { label: "Unbreakable", values: { parent: text.unbreakable, current: text.identifier }, width: 320 },
    { label: "Right-to-left", values: { parent: shape.rtl, current: shape.mixed } },
  ],
  render: (ctx) => {
    const parents = Array.from({ length: ctx.number("levels") }, (_unused, index) =>
      index === 0 ? ctx.text("parent") : folders[index % folders.length]!,
    )
    const shown =
      ctx.on("collapse") && parents.length > 2
        ? [parents[0]!, null, parents[parents.length - 1]!]
        : parents
    const separator = <BreadcrumbSeparator />
    return (
      <Breadcrumb>
        <BreadcrumbList>
          {shown.map((label, index) => (
            <Fragment key={index}>
              <BreadcrumbItem>
                {label === null ? (
                  <BreadcrumbEllipsis />
                ) : (
                  <BreadcrumbLink href="#crumb" onClick={(event) => event.preventDefault()}>
                    {label}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              {index < shown.length - 1 || ctx.on("page") || shown.length === 1 ? separator : null}
            </Fragment>
          ))}
          {ctx.on("page") ? (
            <BreadcrumbItem>
              <BreadcrumbPage>{ctx.text("current")}</BreadcrumbPage>
            </BreadcrumbItem>
          ) : null}
        </BreadcrumbList>
      </Breadcrumb>
    )
  },
})
