export type SettingsSection =
  | "about-workspace"
  | "theme"
  | "rename-widget"
  | "manage-area-groups"
  | "area-size-load"
  | "email-server"
  | "intelligence"
  | "users"
  | "floor"
  | "alerts"
  | "processors"
  | "maintenance"
  | "application-monitoring"
  | "fofp"
  | "help"

export type AboutWorkspaceTab = "lumyn" | "lutron" | "client" | "project"

export interface SettingsNavItem {
  id: SettingsSection
  label: string
  locked?: boolean
}

export const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  { id: "about-workspace", label: "About Workspace" },
  { id: "theme", label: "Theme" },
  { id: "rename-widget", label: "Widgets" },
  { id: "manage-area-groups", label: "Manage Area Groups" },
  { id: "area-size-load", label: "Area Size & Load" },
  { id: "email-server", label: "Email Server", locked: true },
  { id: "intelligence", label: "AI Intelligence" },
  { id: "users", label: "Users" },
  { id: "floor", label: "Floor" },
  { id: "alerts", label: "Alerts" },
  { id: "processors", label: "Processors" },
  { id: "maintenance", label: "Maintenance" },
  { id: "application-monitoring", label: "Application Monitoring" },
  { id: "fofp", label: "FOFP" },
  { id: "help", label: "Help" },
]

export const ABOUT_WORKSPACE_TABS: { id: AboutWorkspaceTab; label: string }[] = [
  { id: "lumyn", label: "Lumyn" },
  { id: "lutron", label: "Lutron" },
  { id: "client", label: "Client" },
  { id: "project", label: "Project" },
]
