import '@ant-design/v5-patch-for-react-19';

export { AppShell, type AppShellProps } from './AppShell.tsx';
export { EmbeddedLaunch, type EmbeddedLaunchProps } from './EmbeddedLaunch.tsx';
export { SettingsDrawer } from './SettingsDrawer.tsx';
export { ProfileDrawer } from './ProfileDrawer.tsx';
export { CrudTable, type CrudTableProps } from './components/CrudTable.tsx';
export {
  MetaosOrgTreeSelect,
  MetaosUserSelect,
  type MetaosOrgTreeSelectProps,
  type MetaosUserSelectProps,
} from './components/MetaosDirectory.tsx';
export { BRAND_ICON_PRESETS, renderBrandIcon, renderMenuIcon, type BrandIconPreset } from './icons.tsx';
export {
  DEFAULT_SHELL_PREFERENCES,
  loadShellPreferences,
  saveShellPreferences,
  THEME_COLOR_PRESETS,
  type ContentWidthMode,
  type NavMode,
  type ShellPreferences,
  type ThemeColorPreset,
  type ThemeMode,
  type UiDensity,
} from './preferences.ts';
export { DictTag, Perm, ShellContext, useDict, usePermission, useShellSession, type ShellContextValue } from './context.tsx';
export { UsersPage } from './pages/UsersPage.tsx';
export { RolesPage } from './pages/RolesPage.tsx';
export { MenusPage } from './pages/MenusPage.tsx';
export { DictsPage } from './pages/DictsPage.tsx';
export { SettingsPage } from './pages/SettingsPage.tsx';
export { AuditsPage } from './pages/AuditsPage.tsx';
export {
  createShellApi,
  type ShellAuditRecord,
  type ShellDictItem,
  type ShellDictType,
  type ShellDirectoryOrg,
  type ShellDirectoryUser,
  type ShellOnlineSession,
  type ShellPageResult,
  type ShellPermissionItem,
  type ShellRole,
  type ShellUserDetail,
} from './api.ts';
export {
  loadShellSession,
  logoutShell,
  readCsrfCookie,
  ShellSessionError,
  type ShellHostSession,
  type ShellMenu,
  type ShellSession,
  type ShellTenantSettings,
  type ShellUser,
} from './session.ts';
export {
  createMetaosWindowBridge,
  exchangeLaunchTicket,
  postToShell,
  type MetaosAuthFailedCode,
  type MetaosWindowBridge,
  type MetaosWindowBridgeOptions,
} from './metaos.ts';
