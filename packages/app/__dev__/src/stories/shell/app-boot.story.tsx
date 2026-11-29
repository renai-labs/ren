import { pending } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "App boot",
  section: "System pages",
  description:
    "The first screen while Ren checks who you are (AppBoot, the pending screen of the _authed and _shell routes): in dark mode, inside the shell, an empty sidebar and panel with the logo filling in; outside the shell (creating an organization) and in light mode, the logo alone. It holds until GET /auth/get-session answers.",
  source: ["packages/app/src/components/app-boot.tsx"],
  dropped: "Content and Quantity: it draws no data. Account: it shows before anyone is known.",
  controls: {
    where: control.select(
      "Path",
      [
        { value: "/tasks", label: "Inside the shell (/tasks)" },
        { value: "/organizations/new", label: "Outside the shell (/organizations/new): logo only" },
      ],
      "/tasks",
    ),
    sidebarOpen: control.boolean("Sidebar open (saved)", true, { group: "Preferences" }),
    sidebarWidth: control.select(
      "Sidebar width (saved)",
      [
        { value: "default", label: "Default" },
        { value: "200", label: "200px" },
        { value: "420", label: "420px" },
      ],
      "default",
      { group: "Preferences" },
    ),
  },
  route: (ctx) => ctx.get("where"),
  storage: (ctx) => ({
    "sidebar.open.v1": ctx.on("sidebarOpen"),
    "sidebar.width.v1": ctx.is("sidebarWidth", "default") ? null : Number(ctx.get("sidebarWidth")),
  }),
  api: () => ({ "GET /auth/get-session": pending }),
})
