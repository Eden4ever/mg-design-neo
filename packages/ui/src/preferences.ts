export type ThemeMode = 'light' | 'dark';
export type NavMode = 'top' | 'side' | 'mix';
export type UiDensity = 'default' | 'compact';
export type ContentWidthMode = 'boxed' | 'fluid';

export interface ShellPreferences {
  mode: ThemeMode;
  primaryColor: string;
  navMode: NavMode;
  density: UiDensity;
  contentWidth: ContentWidthMode;
  showBreadcrumb: boolean;
  showTabs: boolean;
}

export interface ThemeColorPreset {
  name: string;
  color: string;
}

export const THEME_COLOR_PRESETS: ThemeColorPreset[] = [
  { name: '科技蓝', color: '#0052d9' },
  { name: '极客蓝', color: '#2563eb' },
  { name: '靛青紫', color: '#6366f1' },
  { name: '青碧色', color: '#0891b2' },
  { name: '翡翠绿', color: '#059669' },
  { name: '琥珀橙', color: '#d97706' },
  { name: '玫瑰红', color: '#e11d48' },
];

export const DEFAULT_SHELL_PREFERENCES: ShellPreferences = {
  mode: 'light',
  primaryColor: '#0052d9',
  navMode: 'top',
  density: 'default',
  contentWidth: 'boxed',
  showBreadcrumb: true,
  showTabs: true,
};

const STORAGE_KEY = 'mg_shell_preferences_v1';

export function loadShellPreferences(overrides?: Partial<ShellPreferences>): ShellPreferences {
  const base: ShellPreferences = { ...DEFAULT_SHELL_PREFERENCES, ...overrides };
  if (typeof window === 'undefined') return base;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<ShellPreferences>;
    return {
      mode: parsed.mode === 'dark' ? 'dark' : parsed.mode === 'light' ? 'light' : base.mode,
      primaryColor:
        typeof parsed.primaryColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.primaryColor)
          ? parsed.primaryColor
          : base.primaryColor,
      navMode:
        parsed.navMode === 'top' || parsed.navMode === 'side' || parsed.navMode === 'mix'
          ? parsed.navMode
          : base.navMode,
      density: parsed.density === 'compact' ? 'compact' : parsed.density === 'default' ? 'default' : base.density,
      contentWidth:
        parsed.contentWidth === 'fluid'
          ? 'fluid'
          : parsed.contentWidth === 'boxed'
            ? 'boxed'
            : base.contentWidth,
      showBreadcrumb: typeof parsed.showBreadcrumb === 'boolean' ? parsed.showBreadcrumb : base.showBreadcrumb,
      showTabs: typeof parsed.showTabs === 'boolean' ? parsed.showTabs : base.showTabs,
    };
  } catch {
    return base;
  }
}

export function saveShellPreferences(prefs: ShellPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略受限环境下的 localStorage 写入异常
  }
}
