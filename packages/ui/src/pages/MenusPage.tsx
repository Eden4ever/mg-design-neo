import { Paragraph, Text } from '../Typography.tsx';
import {
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createShellApi, type ShellPermissionItem } from '../api.ts';
import { useShellSession } from '../context.tsx';
import { renderMenuIcon } from '../icons.tsx';
import type { ShellMenu } from '../session.ts';

interface MenuTreeRow extends ShellMenu {
  children?: MenuTreeRow[];
}

const ICON_OPTIONS = [
  { label: '首页 (home)', value: 'home' },
  { label: '业务 (business)', value: 'business' },
  { label: '订单 (orders)', value: 'orders' },
  { label: '报表 (reports)', value: 'reports' },
  { label: '系统 (system)', value: 'system' },
  { label: '用户 (users)', value: 'users' },
  { label: '角色 (roles)', value: 'roles' },
  { label: '字典 (dicts)', value: 'dicts' },
  { label: '配置 (settings)', value: 'settings' },
  { label: '日志 (audits)', value: 'audits' },
  { label: '网格 (grid)', value: 'grid' },
];

/** 壳内置系统管理页：菜单管理（树形列表、新增/编辑/排序/显隐/图标配置/恢复默认，即时同步导航栏）。 */
export function MenusPage({ basePath: propBasePath }: { basePath?: string }) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [msgApi, contextHolder] = message.useMessage();
  const [form] = Form.useForm<{
    key: string;
    label: string;
    permission: string;
    parentKey?: string;
    icon?: string;
    path?: string;
    sort: number;
    visible: boolean;
  }>();

  const [menus, setMenus] = useState<ShellMenu[]>([]);
  const [permissions, setPermissions] = useState<ShellPermissionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ShellMenu | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!basePath) return;
    setLoading(true);
    try {
      const [menuList, permList] = await Promise.all([api.listMenus(), api.listPermissions()]);
      setMenus(menuList);
      setPermissions(permList);
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, basePath, msgApi]);

  useEffect(() => {
    void load();
  }, [load]);

  const treeData = useMemo<MenuTreeRow[]>(() => {
    const roots = menus.filter((m) => !m.parentKey);
    return roots.map((root) => {
      const children = menus.filter((item) => item.parentKey === root.key);
      return children.length > 0 ? { ...root, children } : { ...root };
    });
  }, [menus]);

  const parentOptions = useMemo(
    () =>
      menus
        .filter((m) => !m.parentKey && m.key !== editing?.key)
        .map((m) => ({ label: `${m.label} (${m.key})`, value: m.key })),
    [editing?.key, menus],
  );

  const permOptions = useMemo(
    () => permissions.map((p) => ({ label: `${p.name} (${p.code})`, value: p.code })),
    [permissions],
  );

  function openCreate(defaultParent?: string) {
    setEditing(null);
    form.setFieldsValue({
      key: '',
      label: '',
      permission: permissions.find((p) => !p.code.startsWith('system:'))?.code || permissions[0]?.code || '',
      parentKey: defaultParent,
      icon: 'grid',
      path: '',
      sort: (menus.length + 1) * 10,
      visible: true,
    });
    setModalOpen(true);
  }

  function openEdit(row: ShellMenu) {
    setEditing(row);
    form.setFieldsValue({
      key: row.key,
      label: row.label,
      permission: row.permission,
      parentKey: row.parentKey,
      icon: row.icon || row.key,
      path: row.path || '',
      sort: row.sort ?? 0,
      visible: row.visible !== false,
    });
    setModalOpen(true);
  }

  async function handleSave() {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        await api.updateMenu(editing.key, {
          label: values.label,
          permission: values.permission,
          parentKey: values.parentKey || null,
          icon: values.icon,
          path: values.path,
          sort: values.sort,
          visible: values.visible,
        });
        msgApi.success('菜单已更新并同步导航');
      } else {
        await api.createMenu({
          key: values.key,
          label: values.label,
          permission: values.permission,
          parentKey: values.parentKey || undefined,
          icon: values.icon,
          path: values.path,
          sort: values.sort,
          visible: values.visible,
        });
        msgApi.success('菜单已新增并同步导航');
      }
      setModalOpen(false);
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleVisible(row: ShellMenu, visible: boolean) {
    try {
      await api.updateMenu(row.key, { visible });
      msgApi.success(visible ? `已显示「${row.label}」` : `已隐藏「${row.label}」`);
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function handleDelete(key: string) {
    try {
      await api.deleteMenu(key);
      msgApi.success('自定义菜单已删除');
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function handleReset() {
    try {
      await api.resetMenus();
      msgApi.success('已恢复默认菜单结构');
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  return (
    <>
      {contextHolder}
      <Card
        className="mg-card"
        title={`菜单结构（共 ${menus.length} 项）`}
        extra={
          <Space wrap size={8}>
            <Button onClick={() => void load()}>刷新</Button>
            <Popconfirm title="确认恢复默认菜单配置？自定义菜单将被清除。" onConfirm={() => void handleReset()}>
              <Button>恢复默认</Button>
            </Popconfirm>
            <Button type="primary" onClick={() => openCreate()}>
              新增菜单
            </Button>
          </Space>
        }
      >
        <Table
          rowKey="key"
          loading={loading}
          scroll={{ x: 'max-content' }}
          dataSource={treeData}
          pagination={false}
          expandable={{ defaultExpandAllRows: true }}
          columns={[
            {
              title: '菜单名称',
              width: 240,
              render: (_, row) => (
                <Space size={8}>
                  <span style={{ display: 'inline-flex', color: 'var(--mg-primary)' }}>
                    {renderMenuIcon(row.icon || row.key)}
                  </span>
                  <Text strong>{row.label}</Text>
                  {row.builtIn ? <Tag color="blue">内置</Tag> : <Tag color="purple">自定义</Tag>}
                </Space>
              ),
            },
            {
              title: '菜单标识',
              dataIndex: 'key',
              width: 170,
              render: (key: string) => <span className="mg-code">{key}</span>,
            },
            {
              title: '绑定权限',
              dataIndex: 'permission',
              width: 170,
              render: (perm: string) => <span className="mg-code">{perm}</span>,
            },
            {
              title: '排序',
              dataIndex: 'sort',
              width: 76,
              align: 'center',
              render: (sort?: number) => sort ?? 0,
            },
            {
              title: '显示状态',
              width: 96,
              render: (_, row) => (
                <Switch
                  size="small"
                  checked={row.visible !== false}
                  onChange={(checked) => void toggleVisible(row, checked)}
                />
              ),
            },
            {
              title: '操作',
              width: 200,
              render: (_, row) => (
                <Space size={0} split={<Divider type="vertical" />}>
                  <Button type="link" className="mg-action-btn" onClick={() => openEdit(row)}>
                    编辑
                  </Button>
                  {!row.parentKey ? (
                    <Button type="link" className="mg-action-btn" onClick={() => openCreate(row.key)}>
                      加子菜单
                    </Button>
                  ) : null}
                  {!row.builtIn ? (
                    <Popconfirm title={`确认删除菜单「${row.label}」？`} onConfirm={() => void handleDelete(row.key)}>
                      <Button type="link" danger className="mg-action-btn">
                        删除
                      </Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={modalOpen}
        title={editing ? `编辑菜单：${editing.label}` : '新增菜单'}
        confirmLoading={saving}
        onOk={() => void handleSave()}
        onCancel={() => setModalOpen(false)}
        width={540}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                label="菜单标识 (key)"
                name="key"
                rules={[
                  { required: true, message: '请输入菜单标识' },
                  { pattern: /^[a-z0-9:_-]+$/i, message: '仅允许字母、数字、冒号、下划线和连字符' },
                ]}
              >
                <Input disabled={Boolean(editing)} placeholder="例如 analytics" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="菜单名称" name="label" rules={[{ required: true, message: '请输入菜单名称' }]}>
                <Input placeholder="例如 数据分析" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="上级目录（留空为顶级菜单）" name="parentKey">
                <Select allowClear placeholder="无（顶级菜单）" options={parentOptions} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="绑定权限" name="permission" rules={[{ required: true, message: '请选择绑定权限' }]}>
                <Select showSearch options={permOptions} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="菜单图标" name="icon">
                <Select allowClear options={ICON_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="排序" name="sort">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="是否显示" name="visible" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item label="路由路径（可选）" name="path">
            <Input placeholder="例如 /analytics 或外部链接" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
