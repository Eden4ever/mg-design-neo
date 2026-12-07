import '@ant-design/v5-patch-for-react-19';
import { Alert, Button, ConfigProvider, Dropdown, Layout, Menu, theme as antdTheme, Tooltip, Watermark } from 'antd';
import type { MenuProps } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  loadShellSession,
  logoutShell,
  ShellSessionError,
  type ShellSession,
} from './session.ts';
import { createMetaosWindowBridge, type MetaosWindowBridge } from './metaos.ts';
import { ShellContext } from './context.tsx';
import {
  loadShellPreferences,
  saveShellPreferences,
  type ShellPreferences,
} from './preferences.ts';
import { SettingsDrawer } from './SettingsDrawer.tsx';
import { ProfileDrawer } from './ProfileDrawer.tsx';
import { renderBrandIcon, renderMenuIcon } from './icons.tsx';
import { UsersPage } from './pages/UsersPage.tsx';
import { RolesPage } from './pages/RolesPage.tsx';
import { MenusPage } from './pages/MenusPage.tsx';
import { DictsPage } from './pages/DictsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { AuditsPage } from './pages/AuditsPage.tsx';
import './gateway-theme.css';

export interface AppShellProps {
  title: string;
  basePath: string;
  activeKey: string;
  onSelect: (key: string) => void;
  session?: ShellSession | null;
  onRefreshSession?: () => Promise<void> | void;
  autoRenderSystemPages?: boolean;
  defaultPreferences?: Partial<ShellPreferences>;
  parentOrigin?: string | string[];
  recheckIntervalMs?: number;
  onLogout?: () => void;
  onSessionExpired?: () => void;
  children: ReactNode;
}

/**
 * MetaOS 公共应用壳：
 * - 顶栏/左侧/混合三种导航无缝切换；左侧与混合模式下顶栏与侧栏贯通，内容区呈现左上角 16px 内圆角
 * - 内置完整系统管理 6 件套（用户/角色/菜单/字典/系统配置/审计日志），自动渲染零样板代码
 * - 系统名称、图标、水印、公告与页脚版权由系统配置实时驱动
 */
export function AppShell({
  title,
  basePath,
  activeKey,
  onSelect,
  session: controlledSession,
  onRefreshSession,
  autoRenderSystemPages = true,
  defaultPreferences,
  parentOrigin,
  recheckIntervalMs = 30_000,
  onLogout,
  onSessionExpired,
  children,
}: AppShellProps) {
  const isControlled = controlledSession !== undefined;
  const [internalSession, setInternalSession] = useState<ShellSession | null>(null);
  const [fatalError, setFatalError] = useState('');
  const [transientNotice, setTransientNotice] = useState('');
  const [hostVisible, setHostVisible] = useState(true);
  const [preferences, setPreferences] = useState<ShellPreferences>(() => loadShellPreferences(defaultPreferences));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [siderCollapsed, setSiderCollapsed] = useState(false);
  const [openMenuKeys, setOpenMenuKeys] = useState<string[]>([]);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [tabRefreshNonce, setTabRefreshNonce] = useState(0);
  const [announcementDismissed, setAnnouncementDismissed] = useState('');
  const bridgeRef = useRef<MetaosWindowBridge | null>(null);
  const appliedTenantDefaultRef = useRef(false);

  const activeSession = isControlled ? controlledSession : internalSession;
  const user = activeSession?.user ?? null;
  const menus = activeSession?.menus ?? [];
  const tenantSettings = activeSession?.settings;
  const effectiveTitle = tenantSettings?.systemName?.trim() || title;

  const updatePreferences = useCallback((next: ShellPreferences) => {
    setPreferences(next);
    saveShellPreferences(next);
  }, []);

  // 若当前浏览器尚未保存个人偏好，自动继承租户系统配置中的默认外观
  useEffect(() => {
    if (!tenantSettings || appliedTenantDefaultRef.current || typeof window === 'undefined') return;
    appliedTenantDefaultRef.current = true;
    try {
      if (!window.localStorage.getItem('mg_shell_preferences_v1')) {
        setPreferences((prev) => ({
          ...prev,
          primaryColor: tenantSettings.defaultPrimaryColor || prev.primaryColor,
          mode: tenantSettings.defaultThemeMode || prev.mode,
          navMode: tenantSettings.defaultNavMode || prev.navMode,
        }));
      }
    } catch {
      // ignore
    }
  }, [tenantSettings]);

  // 同步文档根节点主题属性、主色变量及浏览器标题
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-mg-theme', preferences.mode);
    document.documentElement.style.setProperty('--mg-primary', preferences.primaryColor);
  }, [preferences.mode, preferences.primaryColor]);

  useEffect(() => {
    if (typeof document === 'undefined' || !effectiveTitle) return;
    document.title = effectiveTitle;
  }, [effectiveTitle]);

  const fetchSession = useCallback(
    async (recheck = false) => {
      try {
        const next = await loadShellSession(basePath, { recheck });
        if (!isControlled) {
          setInternalSession(next);
        } else if (onRefreshSession) {
          await onRefreshSession();
        }
        setFatalError('');
        setTransientNotice('');
      } catch (reason) {
        if (reason instanceof ShellSessionError) {
          if (reason.status === 503) {
            setTransientNotice(reason.message);
            return;
          }
          if (reason.status === 401) {
            bridgeRef.current?.notifySessionExpired();
            onSessionExpired?.();
          }
        }
        setFatalError((reason as Error).message || '加载会话失败');
      }
    },
    [basePath, isControlled, onRefreshSession, onSessionExpired],
  );

  useEffect(() => {
    if (isControlled) return;
    void fetchSession(false);
  }, [fetchSession, isControlled]);

  useEffect(() => {
    if (!parentOrigin) return;
    const bridge = createMetaosWindowBridge({
      parentOrigin,
      basePath,
      onVisibilityChange: (visible) => {
        setHostVisible(visible);
        if (visible) void fetchSession(true);
      },
      onAuthenticated: () => void fetchSession(false),
    });
    bridgeRef.current = bridge;
    bridge.start();
    return () => {
      bridge.dispose();
      bridgeRef.current = null;
    };
  }, [basePath, fetchSession, parentOrigin]);

  useEffect(() => {
    if (!activeSession?.embedded || recheckIntervalMs <= 0) return;
    const onDocumentVisibility = () => {
      if (document.visibilityState === 'visible' && hostVisible) {
        void fetchSession(true);
      }
    };
    document.addEventListener('visibilitychange', onDocumentVisibility);

    if (!hostVisible) {
      return () => document.removeEventListener('visibilitychange', onDocumentVisibility);
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchSession(true);
      }
    }, recheckIntervalMs);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onDocumentVisibility);
    };
  }, [activeSession?.embedded, fetchSession, hostVisible, recheckIntervalMs]);

  const topMenus = useMemo(() => menus.filter((menu) => !menu.parentKey), [menus]);
  const activeMenu = menus.find((menu) => menu.key === activeKey);
  const activeParentKey = activeMenu?.parentKey;
  const activeParentMenu = activeParentKey ? menus.find((menu) => menu.key === activeParentKey) : undefined;
  const activeTopKey = activeParentKey || activeMenu?.key || topMenus[0]?.key || '';
  const activeTopMenu = topMenus.find((m) => m.key === activeTopKey);

  useEffect(() => {
    if (siderCollapsed) return;
    setOpenMenuKeys((prev) => {
      if (prev.length === 0) return topMenus.map((m) => m.key);
      if (activeParentKey && !prev.includes(activeParentKey)) return [...prev, activeParentKey];
      return prev;
    });
  }, [activeParentKey, siderCollapsed, topMenus]);

  // 多页签自动记录访问页面，并随租户/权限切换自动清理无权页签
  useEffect(() => {
    if (!activeKey) return;
    const validKeys = new Set(menus.map((m) => m.key));
    setOpenTabs((prev) => {
      const kept = prev.filter((k) => validKeys.has(k));
      if (!validKeys.has(activeKey)) return kept;
      return kept.includes(activeKey) ? kept : [...kept, activeKey];
    });
  }, [activeKey, menus]);

  function closeTab(targetKey: string) {
    setOpenTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.indexOf(targetKey);
      const next = prev.filter((k) => k !== targetKey);
      if (targetKey === activeKey && next.length > 0) {
        const fallback = next[Math.max(0, idx - 1)] || next[0]!;
        onSelect(fallback);
      }
      return next;
    });
  }

  const sideMenuItems = useMemo<MenuProps['items']>(() => {
    if (preferences.navMode === 'mix') {
      const children = menus.filter((item) => item.parentKey === activeTopKey);
      return children.map((child) => ({
        key: child.key,
        icon: renderMenuIcon(child.icon || child.key),
        label: child.label,
      }));
    }
    return topMenus.map((top) => {
      const children = menus.filter((item) => item.parentKey === top.key);
      if (children.length === 0) {
        return { key: top.key, icon: renderMenuIcon(top.icon || top.key), label: top.label };
      }
      return {
        key: top.key,
        icon: renderMenuIcon(top.icon || top.key),
        label: top.label,
        children: children.map((child) => ({
          key: child.key,
          icon: renderMenuIcon(child.icon || child.key),
          label: child.label,
        })),
      };
    });
  }, [activeTopKey, menus, preferences.navMode, topMenus]);

  const hasSideSider =
    preferences.navMode === 'side' ||
    (preferences.navMode === 'mix' && Boolean(sideMenuItems && sideMenuItems.length > 0));

  const contextValue = useMemo(
    () => ({
      basePath,
      session: activeSession,
      refreshSession: fetchSession,
    }),
    [activeSession, basePath, fetchSession],
  );

  async function handleLogout() {
    await logoutShell(basePath);
    bridgeRef.current?.notifySessionEnded();
    if (!isControlled) setInternalSession(null);
    onLogout?.();
  }

  function renderMainContent(): ReactNode {
    if (fatalError) {
      return (
        <Alert
          type="error"
          showIcon
          message={fatalError}
          action={<Button onClick={() => window.location.reload()}>重新加载</Button>}
        />
      );
    }

    if (autoRenderSystemPages && user?.tenantAdmin) {
      if (activeKey === 'system' || activeKey === 'system:users') return <UsersPage />;
      if (activeKey === 'system:roles') return <RolesPage />;
      if (activeKey === 'system:menus') return <MenusPage />;
      if (activeKey === 'system:dicts') return <DictsPage />;
      if (activeKey === 'system:settings') return <SettingsPage />;
      if (activeKey === 'system:audits') return <AuditsPage />;
    }

    return children;
  }

  const userInitial = (user?.displayName || user?.username || 'U').trim().slice(0, 1);
  const tenantName = (activeSession?.tenantName || user?.tenantName || '').trim();
  const isUuidLike = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
  const displayTenantLabel = tenantName || (user?.tenantId && !isUuidLike(user.tenantId) ? user.tenantId : '');
  const isDark = preferences.mode === 'dark';
  const isFluid = preferences.contentWidth === 'fluid' || hasSideSider;

  const algorithms = useMemo(() => {
    const list = [isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
    if (preferences.density === 'compact') list.push(antdTheme.compactAlgorithm);
    return list;
  }, [isDark, preferences.density]);

  const rightActions = (
    <div className="mg-nav-right">
      {user && displayTenantLabel ? (
        <Tooltip title={tenantName ? `当前租户：${tenantName}` : `当前租户：${user.tenantId}`}>
          <span className="mg-tenant-pill">
            <span className="mg-tenant-dot" />
            <span className="mg-tenant-id">{displayTenantLabel}</span>
          </span>
        </Tooltip>
      ) : null}

      <Tooltip title={isDark ? '切换白天模式' : '切换黑夜模式'}>
        <button
          type="button"
          className="mg-icon-btn"
          aria-label={isDark ? '切换白天模式' : '切换黑夜模式'}
          onClick={() => updatePreferences({ ...preferences, mode: isDark ? 'light' : 'dark' })}
        >
          {isDark ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.8" />
              <path
                d="M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.8 6.8 0 0 0 9.8 9.8Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>
      </Tooltip>

      <Tooltip title="界面与导航设置">
        <button
          type="button"
          className="mg-icon-btn"
          aria-label="界面与导航设置"
          onClick={() => setSettingsOpen(true)}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.8" />
            <path
              d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </Tooltip>

      {user ? (
        <>
          <Tooltip title="查看个人中心与权限">
            <button
              type="button"
              className="mg-user-box"
              aria-label="查看个人中心"
              onClick={() => setProfileOpen(true)}
            >
              <span className="mg-avatar">{userInitial}</span>
              <span className="mg-user-name">{user.displayName}</span>
              <span className={user.tenantAdmin ? 'mg-role mg-role-admin' : 'mg-role mg-role-user'}>
                {user.tenantAdmin ? '管理员' : '成员'}
              </span>
            </button>
          </Tooltip>
          <Button type="text" className="mg-logout-btn" onClick={() => void handleLogout()}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M6 2.5H3.5A1.5 1.5 0 0 0 2 4v8a1.5 1.5 0 0 0 1.5 1.5H6M10.5 11.5L14 8l-3.5-3.5M14 8H6"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="mg-logout-label">退出</span>
          </Button>
        </>
      ) : (
        <div className="mg-user-box">
          <span className="mg-user-name">加载中</span>
        </div>
      )}
    </div>
  );

  const showAnnouncement = Boolean(
    tenantSettings?.announcement && tenantSettings.announcement !== announcementDismissed,
  );

  const menuMap = useMemo(() => new Map(menus.map((m) => [m.key, m])), [menus]);

  const tabActionItems: MenuProps['items'] = [
    { key: 'refresh', label: '刷新当前页', onClick: () => setTabRefreshNonce((n) => n + 1) },
    {
      key: 'close-others',
      label: '关闭其他页签',
      disabled: openTabs.length <= 1,
      onClick: () => setOpenTabs([activeKey]),
    },
    {
      key: 'close-all',
      label: '关闭全部并回首页',
      disabled: openTabs.length <= 1,
      onClick: () => {
        const homeKey = menus[0]?.key || activeKey;
        setOpenTabs([homeKey]);
        onSelect(homeKey);
      },
    },
  ];

  const mainContentNode = (
    <Layout.Content className={hasSideSider ? 'mg-main mg-main-inset' : 'mg-main'}>
      <div className={isFluid ? 'mg-page-wrap fluid' : 'mg-page-wrap'}>
        {preferences.showTabs && user && openTabs.length > 0 ? (
          <div className="mg-tabs-bar">
            <div className="mg-tabs-scroll">
              {openTabs.map((key) => {
                const item = menuMap.get(key);
                if (!item) return null;
                const active = key === activeKey;
                return (
                  <button
                    type="button"
                    key={key}
                    className={active ? 'mg-tab-pill active' : 'mg-tab-pill'}
                    onClick={() => onSelect(key)}
                  >
                    <span>{item.label}</span>
                    {openTabs.length > 1 ? (
                      <span
                        className="mg-tab-close"
                        role="button"
                        aria-label={`关闭 ${item.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(key);
                        }}
                      >
                        ×
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <Dropdown menu={{ items: tabActionItems }} placement="bottomRight">
              <button type="button" className="mg-icon-btn" aria-label="页签操作" style={{ width: 28, height: 28 }}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M4 6l4 4 4-4"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </Dropdown>
          </div>
        ) : null}

        {showAnnouncement && tenantSettings ? (
          <Alert
            type={tenantSettings.announcementType}
            showIcon
            closable
            message={tenantSettings.announcement}
            onClose={() => setAnnouncementDismissed(tenantSettings.announcement)}
            style={{ marginBottom: 14, borderRadius: 10 }}
          />
        ) : null}

        {preferences.showBreadcrumb && user && activeMenu ? (
          <div className="mg-page-header">
            <div className="mg-page-title-group">
              <h1 className="mg-page-title">{activeMenu.label}</h1>
              <span className="mg-page-crumb">
                {activeParentMenu
                  ? `${activeParentMenu.label} / ${activeMenu.label}`
                  : `${effectiveTitle} / ${activeMenu.label}`}
              </span>
            </div>
          </div>
        ) : null}

        {transientNotice ? (
          <Alert
            type="warning"
            showIcon
            message={transientNotice}
            style={{ marginBottom: 14, borderRadius: 10 }}
            action={
              <Button size="small" onClick={() => void fetchSession(true)}>
                重试复核
              </Button>
            }
          />
        ) : null}

        <div key={`${activeKey}-${tabRefreshNonce}`}>{renderMainContent()}</div>
      </div>

      {tenantSettings?.copyright ? <footer className="mg-footer">{tenantSettings.copyright}</footer> : null}
    </Layout.Content>
  );

  const shellContent = (
    <Layout style={{ minHeight: '100vh', background: hasSideSider ? 'var(--mg-surface)' : 'var(--mg-bg)' }}>
      {/* 统一全宽顶栏：有左侧栏时与左侧栏贯通无底边线 */}
      <Layout.Header className={hasSideSider ? 'mg-navbar mg-navbar-seamless' : 'mg-navbar'}>
        <div className={isFluid ? 'mg-navbar-inner fluid' : 'mg-navbar-inner'}>
          <span className="mg-brand" title={tenantSettings?.systemSubtitle || effectiveTitle}>
            {renderBrandIcon(tenantSettings?.logoType, tenantSettings?.logoValue, effectiveTitle, 28)}
            <span>{effectiveTitle}</span>
          </span>

          {preferences.navMode === 'side' ? (
            <div className="mg-nav" style={{ paddingLeft: 12 }}>
              <span className="mg-page-crumb">
                {activeParentMenu
                  ? `${activeParentMenu.label} / ${activeMenu?.label || ''}`
                  : activeMenu?.label || effectiveTitle}
              </span>
            </div>
          ) : (
            <>
              <span className="mg-brand-sep" />
              <nav className="mg-nav">
                {topMenus.map((menu) => {
                  const childrenMenus = menus.filter((item) => item.parentKey === menu.key);
                  const active = activeKey === menu.key || activeParentKey === menu.key;
                  const showDropdown = preferences.navMode === 'top' && childrenMenus.length > 0;
                  return (
                    <div className={active ? 'mg-nav-group active' : 'mg-nav-group'} key={menu.key}>
                      <button
                        type="button"
                        className={active ? 'mg-nav-btn active' : 'mg-nav-btn'}
                        onClick={() => onSelect(childrenMenus[0]?.key || menu.key)}
                      >
                        <span>{menu.label}</span>
                        {showDropdown ? (
                          <svg className="mg-nav-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                            <path
                              d="M4 6l4 4 4-4"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : null}
                      </button>
                      {showDropdown ? (
                        <div className="mg-submenu-wrap">
                          <div className="mg-submenu">
                            {childrenMenus.map((child) => (
                              <button
                                type="button"
                                key={child.key}
                                className={activeKey === child.key ? 'mg-sub-btn active' : 'mg-sub-btn'}
                                onClick={() => onSelect(child.key)}
                              >
                                <span>{child.label}</span>
                                {activeKey === child.key ? <span className="mg-sub-dot" /> : null}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </nav>
            </>
          )}

          {rightActions}
        </div>
      </Layout.Header>

      {hasSideSider ? (
        <Layout className="mg-body-seamless">
          <Layout.Sider
            className="mg-sider"
            width={preferences.navMode === 'side' ? 228 : 212}
            collapsedWidth={68}
            collapsed={preferences.navMode === 'side' ? siderCollapsed : false}
            theme={isDark ? 'dark' : 'light'}
          >
            {preferences.navMode === 'mix' && activeTopMenu ? (
              <div className="mg-sider-module-head">
                <span className="mg-sider-module-icon">
                  {renderMenuIcon(activeTopMenu.icon || activeTopMenu.key)}
                </span>
                <span>{activeTopMenu.label}</span>
              </div>
            ) : null}

            <div className="mg-sider-scroll">
              <Menu
                mode="inline"
                theme={isDark ? 'dark' : 'light'}
                className="mg-sider-menu"
                inlineIndent={16}
                selectedKeys={[activeKey]}
                openKeys={
                  preferences.navMode === 'side' && !siderCollapsed ? openMenuKeys : undefined
                }
                onOpenChange={
                  preferences.navMode === 'side' ? (keys) => setOpenMenuKeys(keys.map(String)) : undefined
                }
                items={sideMenuItems}
                onClick={({ key }) => onSelect(String(key))}
              />
            </div>

            {preferences.navMode === 'side' ? (
              <div className="mg-sider-footer">
                <Tooltip title={siderCollapsed ? '展开导航' : '收起导航'} placement="right">
                  <button
                    type="button"
                    className="mg-sider-collapse-btn"
                    aria-label={siderCollapsed ? '展开导航' : '收起导航'}
                    onClick={() => setSiderCollapsed((v) => !v)}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                      style={{ transform: siderCollapsed ? 'rotate(180deg)' : undefined, transition: 'transform 0.2s' }}
                    >
                      <path
                        d="M10 3.5 5.5 8 10 12.5"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    {!siderCollapsed ? <span>收起导航</span> : null}
                  </button>
                </Tooltip>
              </div>
            ) : null}
          </Layout.Sider>
          {mainContentNode}
        </Layout>
      ) : (
        mainContentNode
      )}
    </Layout>
  );

  const rootStyle = { '--mg-primary': preferences.primaryColor } as CSSProperties;

  return (
    <ConfigProvider
      button={{ autoInsertSpace: false }}
      theme={{
        algorithm: algorithms,
        token: {
          colorPrimary: preferences.primaryColor,
          colorInfo: preferences.primaryColor,
          colorBgLayout: isDark ? '#0b1120' : '#f5f7fb',
          colorBgContainer: isDark ? '#131c2e' : '#ffffff',
          colorBorderSecondary: isDark ? '#23304a' : '#e6ecf5',
          borderRadius: 8,
          fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "Microsoft YaHei", sans-serif',
        },
        components: {
          Card: { borderRadiusLG: 12 },
          Table: {
            headerBg: isDark ? '#182338' : '#f8fafc',
            headerColor: isDark ? '#cbd5e1' : '#475569',
            borderColor: isDark ? '#1d2940' : '#f1f5f9',
          },
          Modal: { borderRadiusLG: 12 },
        },
      }}
    >
      <ShellContext.Provider value={contextValue}>
        <div className="mg-shell-root" data-mg-theme={preferences.mode} style={rootStyle}>
          {tenantSettings?.watermarkEnabled && user ? (
            <Watermark
              content={[user.displayName, tenantName || user.username]}
              font={{ color: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)', fontSize: 13 }}
            >
              {shellContent}
            </Watermark>
          ) : (
            shellContent
          )}

          <SettingsDrawer
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            preferences={preferences}
            onChange={updatePreferences}
          />

          <ProfileDrawer
            open={profileOpen}
            onClose={() => setProfileOpen(false)}
            session={activeSession}
            onLogout={() => void handleLogout()}
          />
        </div>
      </ShellContext.Provider>
    </ConfigProvider>
  );
}
