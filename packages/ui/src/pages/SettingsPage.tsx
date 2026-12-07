import {
  Button,
  Card,
  Col,
  ColorPicker,
  Form,
  Input,
  message,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Typography,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createShellApi } from '../api.ts';
import { useShellSession } from '../context.tsx';
import { BRAND_ICON_PRESETS, renderBrandIcon } from '../icons.tsx';
import { THEME_COLOR_PRESETS } from '../preferences.ts';
import type { ShellTenantSettings } from '../session.ts';

type SettingsFormValues = Omit<ShellTenantSettings, 'tenantId' | 'updatedAt'>;

/** 壳内置系统管理页：租户系统配置（系统名称、图标、版权、安全水印、公告条及默认外观）。 */
export function SettingsPage({ basePath: propBasePath }: { basePath?: string }) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [msgApi, contextHolder] = message.useMessage();
  const [form] = Form.useForm<SettingsFormValues>();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const watched = Form.useWatch([], form);

  const load = useCallback(async () => {
    if (!basePath) return;
    setLoading(true);
    try {
      const data = await api.getSettings();
      form.setFieldsValue({
        systemName: data.systemName,
        systemSubtitle: data.systemSubtitle,
        logoType: data.logoType,
        logoValue: data.logoValue,
        copyright: data.copyright,
        watermarkEnabled: data.watermarkEnabled,
        announcement: data.announcement,
        announcementType: data.announcementType,
        defaultPrimaryColor: data.defaultPrimaryColor,
        defaultThemeMode: data.defaultThemeMode,
        defaultNavMode: data.defaultNavMode,
      });
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, basePath, form, msgApi]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave() {
    const values = await form.validateFields();
    setSaving(true);
    try {
      await api.updateSettings(values);
      msgApi.success('系统配置已保存并实时生效');
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    try {
      await api.resetSettings();
      msgApi.success('已恢复默认系统配置');
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  function handleUploadLogo(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      msgApi.error('请选择图片文件（PNG / SVG / JPG / WebP）');
      return;
    }
    if (file.size > 120 * 1024) {
      msgApi.error('图标文件请控制在 120KB 以内');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        form.setFieldsValue({ logoType: 'url', logoValue: reader.result });
      }
    };
    reader.readAsDataURL(file);
  }

  const previewName = watched?.systemName || '示例应用';
  const previewSubtitle = watched?.systemSubtitle || '';
  const previewLogoType = watched?.logoType || 'text';
  const previewLogoValue = watched?.logoValue || '';

  return (
    <>
      {contextHolder}
      <Form form={form} layout="vertical" disabled={loading}>
        <Space direction="vertical" style={{ width: '100%' }} size={16}>
          {/* 实时品牌效果预览卡 */}
          <Card
            className="mg-card"
            title="品牌实时预览"
            extra={
              <Space>
                <Popconfirm title="确认恢复默认系统配置？" onConfirm={() => void handleReset()}>
                  <Button>恢复默认</Button>
                </Popconfirm>
                <Button type="primary" loading={saving} onClick={() => void handleSave()}>
                  保存并生效
                </Button>
              </Space>
            }
          >
            <div className="mg-brand-preview">
              {renderBrandIcon(previewLogoType, previewLogoValue, previewName, 38)}
              <div>
                <div style={{ fontSize: 16, fontWeight: 650, color: 'var(--mg-text)' }}>{previewName}</div>
                <div style={{ fontSize: 12.5, color: 'var(--mg-text-3)', marginTop: 2 }}>
                  {previewSubtitle || '配置系统名称与图标后，顶栏、侧栏及浏览器标签页标题将实时同步'}
                </div>
              </div>
            </div>
          </Card>

          <Row gutter={[16, 16]}>
            {/* 左列：品牌与图标 */}
            <Col xs={24} xxl={12}>
              <Card className="mg-card" title="品牌与图标设置" style={{ height: '100%' }}>
                <Form.Item
                  label="系统名称"
                  name="systemName"
                  rules={[{ required: true, message: '请输入系统名称' }]}
                >
                  <Input maxLength={40} placeholder="例如：元引业务工作台" />
                </Form.Item>
                <Form.Item label="系统副标题 / 简介" name="systemSubtitle">
                  <Input maxLength={80} placeholder="可选，用于品牌说明或页头提示" />
                </Form.Item>
                <Form.Item label="图标方式" name="logoType">
                  <Segmented
                    block
                    options={[
                      { label: '首字徽标', value: 'text' },
                      { label: '内置图标', value: 'preset' },
                      { label: '自定义图片', value: 'url' },
                    ]}
                  />
                </Form.Item>

                {previewLogoType === 'text' ? (
                  <Form.Item label="徽标文字（留空自动取系统名称首字）" name="logoValue">
                    <Input maxLength={2} placeholder="例如：元" />
                  </Form.Item>
                ) : null}

                {previewLogoType === 'preset' ? (
                  <Form.Item label="选择内置矢量图标" name="logoValue">
                    <div className="mg-icon-picker-grid">
                      {BRAND_ICON_PRESETS.map((preset) => {
                        const active = previewLogoValue === preset.key;
                        return (
                          <button
                            type="button"
                            key={preset.key}
                            className={active ? 'mg-icon-pick-card active' : 'mg-icon-pick-card'}
                            onClick={() => form.setFieldValue('logoValue', preset.key)}
                          >
                            {preset.render(20)}
                            <span>{preset.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </Form.Item>
                ) : null}

                {previewLogoType === 'url' ? (
                  <Form.Item label="图片 URL 或本地上传（PNG / SVG，≤ 120KB）" name="logoValue">
                    <Space.Compact style={{ width: '100%' }}>
                      <Input
                        value={previewLogoValue}
                        onChange={(e) => form.setFieldValue('logoValue', e.target.value)}
                        placeholder="https://... 或点击右侧上传本地图片"
                      />
                      <Button onClick={() => fileInputRef.current?.click()}>上传图片</Button>
                    </Space.Compact>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={(e) => handleUploadLogo(e.target.files?.[0])}
                    />
                  </Form.Item>
                ) : null}

                <Form.Item label="页脚版权文字" name="copyright" style={{ marginBottom: 0 }}>
                  <Input maxLength={120} placeholder="例如：© 2026 元引信息 · MetaOS" />
                </Form.Item>
              </Card>
            </Col>

            {/* 右列：安全水印、全局公告、租户默认外观 */}
            <Col xs={24} xxl={12}>
              <Card className="mg-card" title="安全、公告与租户默认外观" style={{ height: '100%' }}>
                <Form.Item
                  label="防截屏安全水印（页面叠加当前用户姓名与租户 ID）"
                  name="watermarkEnabled"
                  valuePropName="checked"
                >
                  <Switch checkedChildren="已开启" unCheckedChildren="关闭" />
                </Form.Item>

                <Row gutter={12}>
                  <Col span={16}>
                    <Form.Item label="全局顶部公告（留空不展示）" name="announcement">
                      <Input maxLength={300} placeholder="例如：本周六 02:00 进行平台升级维护" />
                    </Form.Item>
                  </Col>
                  <Col span={8}>
                    <Form.Item label="公告级别" name="announcementType">
                      <Select
                        options={[
                          { label: '通知 (info)', value: 'info' },
                          { label: '预警 (warning)', value: 'warning' },
                          { label: '喜讯 (success)', value: 'success' },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                </Row>

                <Form.Item label="租户默认主题色（新成员首次访问继承）" name="defaultPrimaryColor">
                  <div className="mg-swatch-row">
                    {THEME_COLOR_PRESETS.map((preset) => {
                      const active = (watched?.defaultPrimaryColor || '').toLowerCase() === preset.color.toLowerCase();
                      return (
                        <button
                          type="button"
                          key={preset.color}
                          aria-label={preset.name}
                          className={active ? 'mg-swatch active' : 'mg-swatch'}
                          style={{ background: preset.color }}
                          onClick={() => form.setFieldValue('defaultPrimaryColor', preset.color)}
                        />
                      );
                    })}
                    <ColorPicker
                      size="small"
                      value={watched?.defaultPrimaryColor || '#0052d9'}
                      onChangeComplete={(c) => form.setFieldValue('defaultPrimaryColor', c.toHexString())}
                    />
                  </div>
                </Form.Item>

                <Row gutter={12}>
                  <Col span={12}>
                    <Form.Item label="默认外观模式" name="defaultThemeMode" style={{ marginBottom: 0 }}>
                      <Segmented
                        block
                        options={[
                          { label: '白天', value: 'light' },
                          { label: '黑夜', value: 'dark' },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  <Col span={12}>
                    <Form.Item label="默认导航方式" name="defaultNavMode" style={{ marginBottom: 0 }}>
                      <Segmented
                        block
                        options={[
                          { label: '顶部', value: 'top' },
                          { label: '左侧', value: 'side' },
                          { label: '混合', value: 'mix' },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
            </Col>
          </Row>
        </Space>
      </Form>
    </>
  );
}
