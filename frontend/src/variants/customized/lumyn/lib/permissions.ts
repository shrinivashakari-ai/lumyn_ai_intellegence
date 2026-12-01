import type { AuthSession, FloorPermission, UserRole } from "../types/auth"
import type { SettingsSection } from "../types/settings"

export const PERMISSION_LEVEL: Record<FloorPermission, number> = {
  monitor: 1,
  monitor_control: 2,
  monitor_control_edit: 3,
}

const SETTINGS_SECTION_ROLES: Record<SettingsSection, UserRole[]> = {
  "about-workspace": ["Superadmin", "Admin"],
  theme: ["Superadmin", "Admin"],
  "rename-widget": ["Superadmin"],
  "manage-area-groups": ["Superadmin", "Admin", "Operator"],
  "area-size-load": ["Superadmin", "Admin", "Operator"],
  "email-server": ["Superadmin", "Admin"],
  intelligence: ["Superadmin", "Admin", "Operator"],
  users: ["Superadmin", "Admin", "Operator"],
  floor: ["Superadmin"],
  alerts: ["Superadmin"],
  processors: ["Superadmin"],
  maintenance: ["Superadmin"],
  "application-monitoring": ["Superadmin"],
  fofp: ["Superadmin"],
  help: ["Superadmin"],
}

export function normalizeRole(value: string): UserRole | "" {
  const trimmed = value.trim().toLowerCase()
  if (trimmed === "superadmin" || trimmed === "super admin") return "Superadmin"
  if (trimmed === "admin") return "Admin"
  if (trimmed === "operator") return "Operator"
  return ""
}

export function isSuperadmin(role: string): boolean {
  return normalizeRole(role) === "Superadmin"
}

export function isAdminOrAbove(role: string): boolean {
  const normalized = normalizeRole(role)
  return normalized === "Superadmin" || normalized === "Admin"
}

export function getMaxOperatorLevel(floors: AuthSession["floors"]): number {
  if (!floors?.length) return 0
  return Math.max(...floors.map((floor) => PERMISSION_LEVEL[floor.floor_permission] ?? 0))
}

export function meetsMinLevel(session: AuthSession | null, minLevel: number): boolean {
  if (!session) return false
  const role = normalizeRole(session.role)
  if (role === "Superadmin" || role === "Admin") return true
  if (role !== "Operator") return false
  return getMaxOperatorLevel(session.floors) >= minLevel
}

export function canViewSettingsSection(role: string, section: SettingsSection): boolean {
  const normalized = normalizeRole(role)
  if (!normalized) return false
  return SETTINGS_SECTION_ROLES[section].includes(normalized)
}

export function getDefaultSettingsSection(role: string): SettingsSection {
  const normalized = normalizeRole(role)
  if (normalized === "Operator") return "manage-area-groups"
  return "about-workspace"
}

export function getVisibleSettingsSections(role: string): SettingsSection[] {
  return (Object.keys(SETTINGS_SECTION_ROLES) as SettingsSection[]).filter((section) =>
    canViewSettingsSection(role, section),
  )
}

export function canCreateRole(actorRole: string, targetRole: UserRole): boolean {
  const actor = normalizeRole(actorRole)
  if (actor === "Superadmin") return targetRole === "Admin" || targetRole === "Operator"
  if (actor === "Admin") return targetRole === "Operator"
  return false
}

export function canManageUser(actorRole: string, targetRole: UserRole): boolean {
  const actor = normalizeRole(actorRole)
  if (actor === "Operator") return false
  if (actor === "Superadmin") return true
  if (actor === "Admin") return targetRole === "Operator"
  return false
}

export function canEditContent(session: AuthSession | null): boolean {
  return meetsMinLevel(session, 3)
}

export function canControlContent(session: AuthSession | null): boolean {
  return meetsMinLevel(session, 2)
}

function operatorLevelOnFloor(session: AuthSession | null, floorId: number): number {
  if (!session) return 0
  const floor = session.floors?.find((item) => item.floor_id === floorId)
  if (!floor) return 0
  return PERMISSION_LEVEL[floor.floor_permission] ?? 0
}

/** Superadmin, Admin, or Operator with at least `minLevel` on this floor. */
export function hasFloorPermissionLevel(
  session: AuthSession | null,
  floorId: number,
  minLevel: number,
): boolean {
  if (!session) return false
  const role = normalizeRole(session.role)
  if (role === "Superadmin" || role === "Admin") return true
  if (role !== "Operator") return false
  return operatorLevelOnFloor(session, floorId) >= minLevel
}

/** Occupancy setting and device lock: level 2 (monitor_control), not edit. */
export function canControlFloor(session: AuthSession | null, floorId: number): boolean {
  return hasFloorPermissionLevel(session, floorId, PERMISSION_LEVEL.monitor_control)
}

export function canEditFloor(session: AuthSession | null, floorId: number): boolean {
  return hasFloorPermissionLevel(session, floorId, PERMISSION_LEVEL.monitor_control_edit)
}

export function canControlFloors(session: AuthSession | null, floorIds: number[]): boolean {
  if (!session) return false
  const role = normalizeRole(session.role)
  if (role === "Superadmin" || role === "Admin") return true
  if (role !== "Operator" || floorIds.length === 0) return false
  return floorIds.every((floorId) => canControlFloor(session, floorId))
}

export function canManageFloors(session: AuthSession | null): boolean {
  return isSuperadmin(session?.role ?? "")
}

export function canUploadHelpFiles(session: AuthSession | null): boolean {
  return isSuperadmin(session?.role ?? "")
}

export function canCreateSchedule(session: AuthSession | null): boolean {
  return canEditContent(session)
}

export function canEditSchedule(session: AuthSession | null): boolean {
  return canEditContent(session)
}

export function canTriggerSchedule(session: AuthSession | null): boolean {
  return canControlContent(session)
}

export function canCreateQuickControl(session: AuthSession | null): boolean {
  return canEditContent(session)
}

export function canEditQuickControl(session: AuthSession | null): boolean {
  return canEditContent(session)
}

export function canTriggerQuickControl(session: AuthSession | null): boolean {
  return canControlContent(session)
}

export function canManageAreaGroups(session: AuthSession | null): boolean {
  return canEditContent(session)
}

/**
 * UI gate for creating user area groups (special: false).
 * Superadmin, Admin, or Operator with monitor_control_edit on at least one floor.
 * The API still requires edit on every floor in the create payload.
 */
export function canCreateUserAreaGroup(session: AuthSession | null): boolean {
  return canEditContent(session)
}

/** Operator must have monitor_control_edit on every floor in the group. Admin and Superadmin always. */
export function canManageUserAreaGroupOnFloors(
  session: AuthSession | null,
  floorIds: number[],
): boolean {
  if (!session) return false
  const role = normalizeRole(session.role)
  if (role === "Superadmin" || role === "Admin") return true
  if (role !== "Operator") return false
  if (floorIds.length === 0) return false
  const levelByFloor = new Map(
    (session.floors ?? []).map((floor) => [
      floor.floor_id,
      PERMISSION_LEVEL[floor.floor_permission] ?? 0,
    ]),
  )
  return floorIds.every(
    (floorId) => (levelByFloor.get(floorId) ?? 0) >= PERMISSION_LEVEL.monitor_control_edit,
  )
}

export function canManageSpecialAreaGroups(session: AuthSession | null): boolean {
  return isSuperadmin(session?.role ?? "")
}
