import { Paragraph, Text } from '../Typography.tsx';
import {
  Button,
  Card,
  Divider,
  Form,
  Input,
  message,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
  Tree,
  Typography,
  type TreeDataNode,
} from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createShellApi, type ShellPermissionItem, type ShellRole } from '../api.ts';
import { useShellSession } from '../context.tsx';

/** 壳内置系统管理页：角色管理与模块权限树勾选（对标若依角色权限配置）。 */
export function RolesPage({ basePath: propBasePath }: { basePath?: string }) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [msgApi, contextHolder] = message.useMessage();
  const [form] = Form.useForm<{ code: string; name: string; description: string }>();

  const [roles, setRoles] = useState<ShellRole[]>([]);
  const [permissions, setPermissions] = useState<ShellPermissionItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<ShellRole | null>(null);
  const [checkedPerms, setCheckedPerms] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!basePath) return;
    setLoading(true);
    try {
      const [roleList, permCatalog] = await Promise.all([api.listRoles(), api.listPermissions()]);
      setRoles(roleList);
      setPermissions(permCatalog);
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, basePath, msgApi]);

  useEffect(() => {
    void load();
  }, [load]);

  const businessPerms = useMemo(() => permissions.filter((item) => !item.code.startsWith('system:')), [permissions]);
  const businessPermCodeSet = useMemo(() => new Set(businessPerms.map((item) => item.code)), [businessPerms]);

  const permissionTree = useMemo<TreeDataNode[]>(() => {
    const groups = new Map<string, ShellPermissionItem[]>();
    for (const perm of businessPerms) {
      const list = groups.get(perm.group) || [];
      list.push(perm);
      groups.set(perm.group, list);
    }
    return [...groups.entries()].map(([group, list]) => ({
      key: `group::${group}`,
      title: group,
      children: list.map((perm) => ({
        key: perm.code,
        title: `${perm.name} (${perm.code})`,
      })),
    }));
  }, [businessPerms]);

  function openCreate() {
    setEditingRole(null);
    form.resetFields();
    setCheckedPerms([]);
    setModalOpen(true);
  }

  function openEdit(role: ShellRole) {
    setEditingRole(role);
    form.setFieldsValue({
      code: role.code,
      name: role.name,
      description: role.description,
    });
    setCheckedPerms(role.permissionCodes.filter((code) => businessPermCodeSet.has(code)));
    setModalOpen(true);
  }

  async function handleSave() {
    const values = await form.validateFields();
    const leafPerms = checkedPerms.filter((key) => businessPermCodeSet.has(key));
    setSaving(true);
    try {
      if (editingRole) {
        await api.updateRole(editingRole.code, {
          name: values.name,
          description: values.description,
          permissionCodes: leafPerms,
        });
        msgApi.success('角色权限已更新');
      } else {
        await api.createRole({
          code: values.code,
          name: values.name,
          description: values.description,
          permissionCodes: leafPerms,
        });
        msgApi.success('角色创建成功');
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

  async function handleDelete(code: string) {
    try {
      await api.deleteRole(code);
      msgApi.success('角色已删除');
      await load();
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  return (
    <>
      {contextHolder}
      <Card
        className="mg-card"
        title={`角色列表（${roles.length}）`}
        extra={
          <Space wrap size={8}>
            <Button onClick={() => void load()}>刷新</Button>
            <Button type="primary" onClick={openCreate}>
              新建角色
            </Button>
          </Space>
        }
      >
        <Table
          rowKey="code"
          loading={loading}
          scroll={{ x: 'max-content' }}
          dataSource={roles}
          pagination={false}
          columns={[
            {
              title: '角色名称',
              width: 200,
              render: (_, row) => (
                <Space size={8}>
                  <Text strong>{row.name}</Text>
                  {row.builtIn ? <Tag color="blue">内置</Tag> : <Tag>自定义</Tag>}
                </Space>
              ),
            },
            {
              title: '角色编码',
              dataIndex: 'code',
              width: 170,
              render: (code: string) => <span className="mg-code">{code}</span>,
            },
            { title: '说明', dataIndex: 'description' },
            {
              title: '已授权限',
              width: 320,
              render: (_, row) => (
                <Space wrap size={[6, 6]}>
                  {row.permissionCodes.slice(0, 4).map((code) => (
                    <span className="mg-code" key={code}>
                      {code}
                    </span>
                  ))}
                  {row.permissionCodes.length > 4 ? <Tag color="blue">+{row.permissionCodes.length - 4}</Tag> : null}
                </Space>
              ),
            },
            {
              title: '操作',
              width: 160,
              render: (_, row) =>
                row.code === 'tenant-admin' ? (
                  <Text type="secondary" style={{ fontSize: 12.5 }}>
                    默认全量权限
                  </Text>
                ) : (
                  <Space size={0} split={<Divider type="vertical" />}>
                    <Button type="link" className="mg-action-btn" onClick={() => openEdit(row)}>
                      配置权限
                    </Button>
                    {!row.builtIn ? (
                      <Popconfirm title={`确认删除角色「${row.name}」？`} onConfirm={() => void handleDelete(row.code)}>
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
        title={editingRole ? `配置角色权限：${editingRole.name}` : '新建业务角色'}
        confirmLoading={saving}
        onOk={() => void handleSave()}
        onCancel={() => setModalOpen(false)}
        width={540}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item
            label="角色编码"
            name="code"
            rules={[
              { required: true, message: '请输入角色编码' },
              { pattern: /^[a-z0-9_-]+$/i, message: '仅允许字母、数字、下划线和连字符' },
            ]}
          >
            <Input disabled={Boolean(editingRole)} placeholder="例如 auditor / operator" />
          </Form.Item>
          <Form.Item label="角色名称" name="name" rules={[{ required: true, message: '请输入角色名称' }]}>
            <Input placeholder="例如 报表专员" />
          </Form.Item>
          <Form.Item label="角色说明" name="description">
            <Input.TextArea rows={2} placeholder="可选备注" />
          </Form.Item>
          <Form.Item label="权限树（勾选可访问的菜单与操作权限）">
            <div
              style={{
                border: '1px solid var(--mg-border)',
                borderRadius: 10,
                background: 'var(--mg-surface-subtle)',
                padding: '10px 12px',
                maxHeight: 240,
                overflowY: 'auto',
              }}
            >
              <Tree
                checkable
                defaultExpandAll
                treeData={permissionTree}
                checkedKeys={checkedPerms}
                onCheck={(keys) => {
                  const next = Array.isArray(keys) ? keys.map(String) : keys.checked.map(String);
                  setCheckedPerms(next);
                }}
              />
            </div>
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
