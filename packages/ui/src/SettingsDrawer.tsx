import { Button, ColorPicker, Divider, Drawer, Segmented, Space, Switch, Tooltip, Typography } from 'antd';
import { Paragraph, Text } from './Typography.tsx';
import {
  DEFAULT_SHELL_PREFERENCES,
  THEME_COLOR_PRESETS,
  type NavMode,
  type ShellPreferences,
} from './preferences.ts';

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  preferences: ShellPreferences;
  onChange: (next: ShellPreferences) => void;
}

const NAV_MODES: Array<{ value: NavMode; label: string; desc: string }> = [
  { value: 'top', label: '顶部导航', desc: '极简顶栏 + 下拉二级菜单' },
  { value: 'side', label: '左侧导航', desc: '经典可折叠多级侧边栏' },
  { value: 'mix', label: '混合导航', desc: '顶栏切一级 + 侧栏二级' },
];

/** 右上角个性化设置抽屉：主题色、白天/黑夜模式、导航方式与界面细节。 */
export function SettingsDrawer({ open, onClose, preferences, onChange }: SettingsDrawerProps) {
  function patch(partial: Partial<ShellPreferences>) {
    onChange({ ...preferences, ...partial });
  }

  return (
    <Drawer
      title="界面与导航设置"
      placement="right"
      width={340}
      open={open}
      onClose={onClose}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            偏好自动保存在当前浏览器
          </Text>
          <Button onClick={() => onChange({ ...DEFAULT_SHELL_PREFERENCES })}>恢复默认</Button>
        </div>
      }
    >
      {/* 1. 外观模式：白天 / 黑夜 */}
      <div className="mg-setting-section">
        <div className="mg-setting-title">外观模式</div>
        <div className="mg-mode-grid">
          <button
            type="button"
            className={preferences.mode === 'light' ? 'mg-mode-card active' : 'mg-mode-card'}
            onClick={() => patch({ mode: 'light' })}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.8" />
              <path
                d="M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
            <span>白天模式</span>
          </button>
          <button
            type="button"
            className={preferences.mode === 'dark' ? 'mg-mode-card active' : 'mg-mode-card'}
            onClick={() => patch({ mode: 'dark' })}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.8 6.8 0 0 0 9.8 9.8Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>黑夜模式</span>
          </button>
        </div>
      </div>

      <Divider style={{ margin: '18px 0' }} />

      {/* 2. 主题色设置 */}
      <div className="mg-setting-section">
        <div className="mg-setting-title">主题色</div>
        <div className="mg-swatch-row">
          {THEME_COLOR_PRESETS.map((preset) => {
            const selected = preferences.primaryColor.toLowerCase() === preset.color.toLowerCase();
            return (
              <Tooltip title={preset.name} key={preset.color}>
                <button
                  type="button"
                  aria-label={preset.name}
                  className={selected ? 'mg-swatch active' : 'mg-swatch'}
                  style={{ background: preset.color }}
                  onClick={() => patch({ primaryColor: preset.color })}
                >
                  {selected ? (
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="M3.5 8.5L6.5 11.5L12.5 5"
                        stroke="#fff"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : null}
                </button>
              </Tooltip>
            );
          })}
          <ColorPicker
            size="small"
            value={preferences.primaryColor}
            onChangeComplete={(color) => patch({ primaryColor: color.toHexString() })}
          />
        </div>
      </div>

      <Divider style={{ margin: '18px 0' }} />

      {/* 3. 导航方式设置 */}
      <div className="mg-setting-section">
        <div className="mg-setting-title">导航方式</div>
        <div className="mg-navmode-grid">
          {NAV_MODES.map((item) => {
            const active = preferences.navMode === item.value;
            return (
              <Tooltip title={item.desc} key={item.value}>
                <button
                  type="button"
                  className={active ? 'mg-navmode-card active' : 'mg-navmode-card'}
                  onClick={() => patch({ navMode: item.value })}
                >
                  <div className={`mg-layout-thumb mg-layout-thumb-${item.value}`}>
                    <span className="mg-thumb-top" />
                    <span className="mg-thumb-side" />
                    <span className="mg-thumb-body" />
                  </div>
                  <span className="mg-navmode-label">{item.label}</span>
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>

      <Divider style={{ margin: '18px 0' }} />

      {/* 4. 界面细节设置 */}
      <div className="mg-setting-section">
        <div className="mg-setting-title">界面细节</div>
        <Space direction="vertical" style={{ width: '100%' }} size={14}>
          <div className="mg-setting-row">
            <span>界面密度</span>
            <Segmented
              size="small"
              value={preferences.density}
              onChange={(val) => patch({ density: val as ShellPreferences['density'] })}
              options={[
                { label: '舒适', value: 'default' },
                { label: '紧凑', value: 'compact' },
              ]}
            />
          </div>
          <div className="mg-setting-row">
            <span>内容区宽度</span>
            <Segmented
              size="small"
              value={preferences.contentWidth}
              onChange={(val) => patch({ contentWidth: val as ShellPreferences['contentWidth'] })}
              options={[
                { label: '定宽', value: 'boxed' },
                { label: '流式全宽', value: 'fluid' },
              ]}
            />
          </div>
          <div className="mg-setting-row">
            <span>显示页头与面包屑</span>
            <Switch
              size="small"
              checked={preferences.showBreadcrumb}
              onChange={(checked) => patch({ showBreadcrumb: checked })}
            />
          </div>
          <div className="mg-setting-row">
            <span>显示多页签栏 (TagsView)</span>
            <Switch
              size="small"
              checked={preferences.showTabs}
              onChange={(checked) => patch({ showTabs: checked })}
            />
          </div>
        </Space>
      </div>
    </Drawer>
  );
}
