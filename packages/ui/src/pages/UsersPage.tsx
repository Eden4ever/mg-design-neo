import { Paragraph, Text } from '../Typography.tsx';
import {
  Button,
  Card,
  Descriptions,
  Divider,
  Drawer,
  Form,
  Input,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createShellApi, type ShellOnlineSession, type ShellRole, type ShellUserDetail } from '../api.ts';
import { useShellSession } from '../context.tsx';
import type { ShellUser } from '../session.ts';

function formatTime(ms: number | null): string {
  if (!ms) return '-';
  return new Date(ms).toLocaleString('zh-CN', { hour12: false });
}

/** 壳内置完整用户管理：查询筛选、编辑姓名、分配角色、转授租户管理员、启停、强制下线、有效权限详情抽屉。 */
export function UsersPage({ basePath: propBasePath }: { basePath?: string }) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [msgApi, contextHolder] = message.useMessage();

  const [activeTab, setActiveTab] = useState<'members' | 'sessions'>('members');
  const [users, setUsers] = useState<ShellUser[]>([]);
  const [roles, setRoles] = useState<ShellRole[]>([]);
  const [sessions, setSessions] = useState<ShellOnlineSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'DISABLED' | undefined>(undefined);

  const [roleModalUser, setRoleModalUser] = useState<ShellUser | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [savingRoles, setSavingRoles] = useState(false);

  const [editUser, setEditUser] = useState<ShellUser | null>(null);
  const [editForm] = Form.useForm<{ displayName: string }>();

  const [detailData, setDetailData] = useState<ShellUserDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const load = useCallback(async () => {
    if (!basePath) return;
    setLoading(true);
    try {
      const [userList, roleList, sessionList] = await Promise.all([
        api.listUsers({ keyword: keyword.trim() || undefined, status: statusFilter }),
        api.listRoles(),
        api.listOnlineSessions(),
      ]);
      setUsers(userList);
      setRoles(roleList);
      setSessions(sessionList);
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, basePath, keyword, msgApi, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const roleNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const role of roles) map.set(role.code, role.name);
    return map;
  }, [roles]);

  const assignableRoleOptions = useMemo(
    () =>
      roles
        .filter((role) => role.code !== 'tenant-admin')
        .map((role) => ({ label: `${role.name} (${role.code})`, value: role.code })),
    [roles],
  );

  async function toggleAdmin(row: ShellUser) {
    try {
      await api.setTenantAdmin(row.id, !row.tenantAdmin);
      msgApi.success(row.tenantAdmin ? '已收回租户管理员身份' : '已授予租户管理员身份');
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function toggleStatus(row: ShellUser) {
    const nextStatus = row.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    try {
      await api.setUserStatus(row.id, nextStatus);
      msgApi.success(nextStatus === 'ACTIVE' ? '账户已启用' : '账户已停用并撤销会话');
      await load();
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function kickUser(row: ShellUser) {
    try {
      await api.forceLogoutUser(row.id);
      msgApi.success(`已强制下线 ${row.displayName} 的全部活跃会话`);
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function kickSingleSession(row: ShellOnlineSession) {
    try {
      await api.kickSession(row.id);
      msgApi.success(`已踢出 ${row.displayName} 的在线会话`);
      await load();
      if (row.isCurrent) await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function openDetail(row: ShellUser) {
    setLoadingDetail(true);
    try {
      setDetailData(await api.getUserDetail(row.id));
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setLoadingDetail(false);
    }
  }

  async function saveEdit() {
    if (!editUser) return;
    const values = await editForm.validateFields();
    try {
      await api.updateUser(editUser.id, { displayName: values.displayName });
      msgApi.success('用户信息已更新');
      setEditUser(null);
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    }
  }

  async function saveRoles() {
    if (!roleModalUser) return;
    setSavingRoles(true);
    try {
      await api.setUserRoles(roleModalUser.id, selectedRoles);
      msgApi.success('角色分配已更新');
      setRoleModalUser(null);
      await load();
      await ctx.refreshSession(false);
    } catch (error) {
      msgApi.error((error as Error).message);
    } finally {
      setSavingRoles(false);
    }
  }

  return (
    <>
      {contextHolder}
      <Card
        className="mg-card"
        activeTabKey={activeTab}
        onTabChange={(k) => setActiveTab(k as 'members' | 'sessions')}
        tabList={[
          { key: 'members', label: `租户成员（${users.length}）` },
          { key: 'sessions', label: `在线会话（${sessions.length}）` },
        ]}
        tabBarExtraContent={
          <Space wrap>
            {activeTab === 'members' ? (
              <>
                <Input.Search
                  allowClear
                  placeholder="搜索用户名 / 姓名"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  onSearch={() => void load()}
                  style={{ width: 220 }}
                />
                <Select
                  allowClear
                  placeholder="账户状态"
                  value={statusFilter}
                  onChange={(val) => setStatusFilter(val)}
                  style={{ width: 120 }}
                  options={[
                    { label: '正常', value: 'ACTIVE' },
                    { label: '停用', value: 'DISABLED' },
                  ]}
                />
              </>
            ) : null}
            <Button onClick={() => void load()}>刷新</Button>
          </Space>
        }
      >
        {activeTab === 'sessions' ? (
          <Table
            rowKey="id"
            loading={loading}
            scroll={{ x: 'max-content' }}
            dataSource={sessions}
            pagination={{ pageSize: 10, showSizeChanger: false }}
            columns={[
              {
                title: '在线用户',
                render: (_, row) => (
                  <Space size={8}>
                    <span className="mg-avatar">{(row.displayName || row.username).slice(0, 1)}</span>
                    <Text strong>{row.displayName}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      @{row.username}
                    </Text>
                    {row.isCurrent ? <Tag color="green">当前会话</Tag> : null}
                  </Space>
                ),
              },
              {
                title: '登录入口',
                width: 140,
                render: (_, row) =>
                  row.embedded ? <Tag color="blue">MetaOS 窗口</Tag> : <Tag color="purple">独立 OIDC</Tag>,
              },
              {
                title: '建立时间',
                dataIndex: 'createdAt',
                width: 180,
                render: (t: number) => formatTime(t),
              },
              {
                title: '最近宿主复核',
                dataIndex: 'lastRecheckedAt',
                width: 180,
                render: (t: number | null) => formatTime(t),
              },
              {
                title: '操作',
                width: 110,
                render: (_, row) => (
                  <Popconfirm
                    title={row.isCurrent ? '确认踢出当前自己的会话？' : `确认踢出 ${row.displayName} 的该条在线会话？`}
                    onConfirm={() => void kickSingleSession(row)}
                  >
                    <Button type="link" danger className="mg-action-btn">
                      强制下线
                    </Button>
                  </Popconfirm>
                ),
              },
            ]}
          />
        ) : (
        <Table
          rowKey="id"
          loading={loading}
          scroll={{ x: 'max-content' }}
          dataSource={users}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          columns={[
            {
              title: '用户',
              render: (_, row) => (
                <Space size={10}>
                  <span className="mg-avatar mg-avatar-lg">{(row.displayName || row.username).slice(0, 1)}</span>
                  <Space direction="vertical" size={0}>
                    <Text strong>{row.displayName}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      @{row.username}
                    </Text>
                  </Space>
                </Space>
              ),
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 90,
              render: (status: ShellUser['status']) =>
                status === 'ACTIVE' ? <Tag color="success">正常</Tag> : <Tag color="error">停用</Tag>,
            },
            {
              title: '角色',
              render: (_, row) => (
                <Space wrap size={[6, 6]}>
                  {row.tenantAdmin ? <Tag color="blue">租户管理员</Tag> : null}
                  {row.roleCodes
                    .filter((code) => code !== 'tenant-admin')
                    .map((code) => (
                      <Tag key={code}>{roleNameMap.get(code) || code}</Tag>
                    ))}
                </Space>
              ),
            },
            {
              title: '操作',
              width: 390,
              render: (_, row) => (
                <Space size={0} split={<Divider type="vertical" />}>
                  <Button type="link" className="mg-action-btn" onClick={() => void openDetail(row)}>
                    详情
                  </Button>
                  <Button
                    type="link"
                    className="mg-action-btn"
                    onClick={() => {
                      setEditUser(row);
                      editForm.setFieldsValue({ displayName: row.displayName });
                    }}
                  >
                    编辑
                  </Button>
                  <Button
                    type="link"
                    className="mg-action-btn"
                    onClick={() => {
                      setRoleModalUser(row);
                      setSelectedRoles(row.roleCodes.filter((code) => code !== 'tenant-admin'));
                    }}
                  >
                    分配角色
                  </Button>
                  <Popconfirm
                    title={row.tenantAdmin ? '确认收回该用户的租户管理员身份？' : '确认将该用户设为租户管理员？'}
                    onConfirm={() => void toggleAdmin(row)}
                  >
                    <Button type="link" className="mg-action-btn">
                      {row.tenantAdmin ? '取消管理员' : '设为管理员'}
                    </Button>
                  </Popconfirm>
                  <Popconfirm
                    title={`确认强制下线 ${row.displayName}？将吊销其全部活跃会话但不停用账户。`}
                    onConfirm={() => void kickUser(row)}
                  >
                    <Button type="link" className="mg-action-btn">
                      下线
                    </Button>
                  </Popconfirm>
                  <Popconfirm
                    title={row.status === 'ACTIVE' ? '停用将立即吊销该用户所有会话，确认继续？' : '确认重新启用该账户？'}
                    onConfirm={() => void toggleStatus(row)}
                  >
                    <Button type="link" danger={row.status === 'ACTIVE'} className="mg-action-btn">
                      {row.status === 'ACTIVE' ? '停用' : '启用'}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
        )}
      </Card>

      <Modal
        open={Boolean(editUser)}
        title={editUser ? `编辑成员：@${editUser.username}` : '编辑成员'}
        onOk={() => void saveEdit()}
        onCancel={() => setEditUser(null)}
      >
        <Form form={editForm} layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item label="展示名称" name="displayName" rules={[{ required: true, message: '请输入展示名称' }]}>
            <Input maxLength={60} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={Boolean(roleModalUser)}
        title={roleModalUser ? `分配业务角色：${roleModalUser.displayName}` : '分配业务角色'}
        confirmLoading={savingRoles}
        onOk={() => void saveRoles()}
        onCancel={() => setRoleModalUser(null)}
      >
        <Paragraph type="secondary" style={{ marginBottom: 12 }}>
          租户管理员身份请通过列表的“设为/取消管理员”单独管理；此处仅配置业务角色。
        </Paragraph>
        <Select
          mode="multiple"
          style={{ width: '100%' }}
          placeholder="选择要授予的角色"
          value={selectedRoles}
          onChange={setSelectedRoles}
          options={assignableRoleOptions}
        />
      </Modal>

      <Drawer
        open={Boolean(detailData) || loadingDetail}
        title={detailData ? `成员权限详情：${detailData.user.displayName}` : '加载中…'}
        width={480}
        loading={loadingDetail}
        onClose={() => setDetailData(null)}
      >
        {detailData ? (
          <Space direction="vertical" style={{ width: '100%' }} size={18}>
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="用户名">@{detailData.user.username}</Descriptions.Item>
              <Descriptions.Item label="租户">{detailData.user.tenantId}</Descriptions.Item>
              <Descriptions.Item label="状态">
                {detailData.user.status === 'ACTIVE' ? <Tag color="success">正常</Tag> : <Tag color="error">停用</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="复合业务标识">
                <span className="mg-code" style={{ wordBreak: 'break-all' }}>
                  {detailData.user.businessUserId}
                </span>
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Text strong style={{ display: 'block', marginBottom: 8 }}>
                有效权限（{detailData.permissions.length}）
              </Text>
              <Space wrap size={[6, 6]}>
                {detailData.permissions.map((code) => (
                  <span className="mg-code" key={code}>
                    {code}
                  </span>
                ))}
              </Space>
            </div>

            <div>
              <Text strong style={{ display: 'block', marginBottom: 8 }}>
                可见菜单（{detailData.menus.length}）
              </Text>
              <Space wrap size={[6, 6]}>
                {detailData.menus.map((m) => (
                  <Tag color={m.parentKey ? 'default' : 'blue'} key={m.key}>
                    {m.label}
                  </Tag>
                ))}
              </Space>
            </div>
          </Space>
        ) : null}
      </Drawer>
    </>
  );
}
