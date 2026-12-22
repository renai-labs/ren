import { RegistryContext } from "@effect/atom-react"
import { ChatReact } from "@ren/chat/react"
import { Outlet } from "@tanstack/react-router"
import { Suspense, useState } from "react"
import { Preference } from "../lib/preference.js"
import { RouteSkeleton } from "./route-skeleton.js"
import { SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from "@ren/ui/sidebar"
import { Tip } from "@ren/ui/tooltip"
import { AppSidebar, SettingsSidebar, SpaceSidebar } from "./sidebar.js"
import { NewTaskDialog, useNewTaskShortcut } from "./new-task-dialog.js"
import { AppBoot } from "./app-boot.js"
import { Loader } from "../lib/loader.js"
import { RouterContext } from "../lib/router-context.js"
import { spacePicker } from "../lib/use-spaces.js"
import { SearchDialog } from "./search-dialog.js"
import { TabBar } from "./tab-strip.js"
import { useMe } from "../lib/use-me.js"
import { useCurrentChat } from "../lib/chat.js"
import { settings, spaceIdOf, tabPage } from "../lib/navigation.js"
import { Routing } from "../lib/routing.js"
import { Keyboard } from "../platform/keyboard.js"
import { Platform } from "../platform/platform.js"
import { SidebarPreferences } from "../lib/sidebar-preferences.js"
import { AppearancePreferences } from "../lib/appearance-preferences.js"

function SidebarOpen() {
  const sidebar = useSidebar()
  if (!sidebar.isMobile) return null
  return (
    <Tip label="Expand sidebar" side="right">
      <SidebarTrigger className="absolute top-2 left-2 z-20 text-muted-foreground" />
    </Tip>
  )
}

export function AppShell() {
  const platform = Platform.usePlatform()
  const me = useMe()
  const chat = useCurrentChat(platform, me.user.id)
  const [searching, setSearching] = useState(false)
  const [creatingTask, setCreatingTask] = useState<boolean>()
  const [sidebarOpen, setOpen] = Preference.useSetting(SidebarPreferences.open)
  const [sidebarWidth, setWidth] = Preference.useSetting(SidebarPreferences.width)
  Keyboard.useKeyDown((event) => {
    if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey) return
    event.preventDefault()
    setSearching((current) => !current)
  })
  useNewTaskShortcut(() => setCreatingTask(true))
  const path = Routing.useRenderedPath()
  const spaceId = spaceIdOf(path)
  const inSettings = tabPage(path) === settings
  const Sidebar = inSettings ? SettingsSidebar : AppSidebar
  const onSearch = () => setSearching(true)
  const tabs = Preference.usePreference(AppearancePreferences.layout) === "tabs"
  const spaces = RouterContext.useRead((api) => api.space.list, spacePicker, Loader.required)
  if (spaces.isPending) return <AppBoot />
  return (
    <RegistryContext key={chat.generation} value={chat.registry}>
      <ChatReact.Provider atoms={chat.atoms}>
        <SidebarProvider
          open={sidebarOpen}
          onOpenChange={setOpen}
          width={sidebarWidth ?? undefined}
          onWidthChange={(next) => setWidth(next ?? null)}
        >
          {tabs ? <TabBar /> : null}
          {spaceId ? <SpaceSidebar spaceId={spaceId} onSearch={onSearch} /> : <Sidebar onSearch={onSearch} />}
          <SidebarInset className="h-svh overflow-hidden">
            <SidebarOpen />
            <div
              data-settings={inSettings ? "" : undefined}
              className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
            >
              <Suspense fallback={<RouteSkeleton />}>
                <Outlet />
              </Suspense>
            </div>
          </SidebarInset>
          <SearchDialog open={searching} onOpenChange={setSearching} />
          <NewTaskDialog open={creatingTask} onOpenChange={setCreatingTask} />
        </SidebarProvider>
      </ChatReact.Provider>
    </RegistryContext>
  )
}
