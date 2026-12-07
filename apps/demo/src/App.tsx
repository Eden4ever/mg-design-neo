import {
  AppShell,
  CrudTable,
  DictTag,
  EmbeddedLaunch,
  loadShellSession,
  MetaosOrgTreeSelect,
  MetaosUserSelect,
  Perm,
  type ShellSession,
} from '@mg-design/ui';
import { Button, Card, Empty, Space, Table, Tag, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';

const API = 'http://127.0.0.1:5190/demo';

interface DatasourceRow {
  id: number;
  name: string;
  type: string;
  databaseName: string;
  status: string;
  tableCount: number;
}

const SAMPLE_ORDERS = [
  { id: 'ORD-1001', title: '企业数据中台订阅', amount: '¥12,800', status: 'paid', updatedAt: '2026-11-30 14:20' },
  { id: 'ORD-1002', title: '数字报告扩容包', amount: '¥3,600', status: 'pending', updatedAt: '2026-11-30 16:05' },
  { id: 'ORD-1003', title: '年度技术支持服务', amount: '¥28,000', status: 'done', updatedAt: '2026-11-29 18:42' },
];

const DEMO_USERS = [
  { ticket: 'alice', label: '租户 A · Alice', primary: true },
  { ticket: 'bob', label: '租户 A · Bob', primary: false },
  { ticket: 'tenant-b-cindy', label: '租户 B · Cindy', primary: false },
  { ticket: 'no-entry-guest', label: '无入口 · Guest', danger: true },
];

/**
 * 示例应用：只写业务页面。
 * 顶栏/侧栏导航、多页签、系统管理 6 件套、个人中心、目录选人组件、按钮权限与跨应用委托全部由壳内置提供。
 */
export function App() {
  // 真实 MetaOS 窗口启动入口页路由（/embedded/launch）
  if (typeof window !== 'undefined' && window.location.pathname.endsWith('/embedded/launch')) {
    return (
      <EmbeddedLaunch
        title="示例应用"
        basePath={API}
        parentOrigin={window.location.origin}
        redirectTo="/"
      />
    );
  }

  const [session, setSession] = useState<ShellSession | null>(null);
  const [page, setPage] = useState('home');
  const [datasources, setDatasources] = useState<DatasourceRow[]>([]);
  const [loadingDs, setLoadingDs] = useState(false);
  const [orderKeyword, setOrderKeyword] = useState('');
  const [selectedOrg, setSelectedOrg] = useState<string | undefined>(undefined);
  const [selectedOwner, setSelectedOwner] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState('选择右侧模拟账号进入（租户首位入驻用户自动成为管理员）');

  const refresh = useCallback(async () => {
    try {
      const next = await loadShellSession(API);
      setSession(next);
      setPage((current) => (next.menus.some((menu) => menu.key === current) ? current : next.menus[0]?.key || 'home'));
    } catch {
      setSession(null);
      setDatasources([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function enter(nextTicket: string) {
    const response = await fetch(`${API}/shell/sso/exchange`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: nextTicket, nonce: `nonce-${nextTicket}` }),
    });
    const result = (await response.json()) as { message?: string };
    setNotice(response.ok ? `${nextTicket} 已通过 MetaOS 窗口票据登录` : result.message || '进入失败');
    setDatasources([]);
    await refresh();
  }

  async function queryDatasources() {
    setLoadingDs(true);
    try {
      const response = await fetch(`${API}/api/datasources`, { credentials: 'include', cache: 'no-store' });
      const payload = (await response.json()) as { rows?: DatasourceRow[]; message?: string };
      if (!response.ok) {
        setNotice(payload.message || '跨应用查询失败');
        return;
      }
      setDatasources(payload.rows || []);
      setNotice('已通过后端 delegation_grant 换取单次 mdu 凭据查询数据中台（浏览器零 Token 暴露）');
    } finally {
      setLoadingDs(false);
    }
  }

  const filteredOrders = useMemo(() => {
    const kw = orderKeyword.trim().toLowerCase();
    if (!kw) return SAMPLE_ORDERS;
    return SAMPLE_ORDERS.filter((o) => o.id.toLowerCase().includes(kw) || o.title.toLowerCase().includes(kw));
  }, [orderKeyword]);

  return (
    <div>
      {/* 紧凑深色 DEV 模拟器栏：仅示例演示用，真实 MetaOS 环境下无需此栏 */}
      <div className="mg-dev-bar">
        <Space size={10} wrap>
          <span className="mg-dev-badge">DEV 窗口模拟器</span>
          <span className="mg-dev-msg">{notice}</span>
        </Space>
        <Space size={6} wrap>
          {DEMO_USERS.map((item) => {
            const isCurrent = session?.user.username === item.ticket;
            return (
              <Button
                key={item.ticket}
                size="small"
                type={isCurrent || item.primary ? 'primary' : 'default'}
                danger={item.danger}
                ghost={!isCurrent && !item.danger}
                onClick={() => void enter(item.ticket)}
                style={{ fontSize: 12 }}
              >
                {item.label}
              </Button>
            );
          })}
        </Space>
      </div>

      {session ? (
        <AppShell
          title="示例应用"
          basePath={API}
          session={session}
          onRefreshSession={refresh}
          activeKey={page}
          onSelect={setPage}
          onLogout={() => {
            setSession(null);
            setDatasources([]);
            setNotice('已退出本应用本地会话（不结束 MetaOS 宿主会话）');
          }}
          onSessionExpired={() => {
            setSession(null);
            setNotice('宿主会话已失效，请重新打开应用');
          }}
        >
          {page === 'home' ? (
            <Space direction="vertical" style={{ width: '100%' }} size={16}>
              <div className="mg-stat-grid">
                <div className="mg-stat-card">
                  <div className="mg-stat-label">当前租户</div>
                  <div className="mg-stat-value">{session.user.tenantId}</div>
                </div>
                <div className="mg-stat-card">
                  <div className="mg-stat-label">登录方式 / 身份</div>
                  <div className="mg-stat-value">
                    {session.embedded ? 'MetaOS 窗口票据' : '独立 OIDC'} ·{' '}
                    {session.user.tenantAdmin ? '租户管理员' : '普通成员'}
                  </div>
                </div>
                <div className="mg-stat-card">
                  <div className="mg-stat-label">已授予权限数</div>
                  <div className="mg-stat-value">{session.permissions.length} 项</div>
                </div>
                <div className="mg-stat-card">
                  <div className="mg-stat-label">复合业务用户标识 (SHA256)</div>
                  <div style={{ marginTop: 4 }}>
                    <span className="mg-code" style={{ fontSize: 11, wordBreak: 'break-all' }}>
                      {session.user.businessUserId.slice(0, 16)}…:{session.user.tenantId}:{session.user.username}
                    </span>
                  </div>
                </div>
              </div>

              <Card
                className="mg-card"
                title="跨应用用户委托查询（调用数据中台 data-governance）"
                extra={
                  <Button type="primary" loading={loadingDs} onClick={() => void queryDatasources()}>
                    跨应用查询数据源
                  </Button>
                }
              >
                {datasources.length > 0 ? (
                  <Table
                    rowKey="id"
                    pagination={false}
                    dataSource={datasources}
                    columns={[
                      {
                        title: '数据源名称',
                        dataIndex: 'name',
                        render: (v: string) => <Typography.Text strong>{v}</Typography.Text>,
                      },
                      { title: '类型', dataIndex: 'type', width: 120, render: (v: string) => <Tag color="blue">{v}</Tag> },
                      {
                        title: '数据库名',
                        dataIndex: 'databaseName',
                        render: (v: string) => <span className="mg-code">{v}</span>,
                      },
                      { title: '表数量', dataIndex: 'tableCount', width: 100, align: 'right' },
                    ]}
                  />
                ) : (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="点击右上角按钮，由后端以当前用户委托凭据查询所属数据源"
                  />
                )}
              </Card>
            </Space>
          ) : null}

          {page === 'orders' ? (
            <CrudTable
              rowKey="id"
              title="订单列表（CrudTable + MetaOS 目录选人/组织 + 字典标签）"
              searchPlaceholder="搜索订单号 / 业务项"
              keyword={orderKeyword}
              onKeywordChange={setOrderKeyword}
              onSearch={setOrderKeyword}
              filters={
                <>
                  <MetaosOrgTreeSelect
                    style={{ width: 180 }}
                    value={selectedOrg}
                    onChange={(v) => setSelectedOrg(v as string | undefined)}
                  />
                  <MetaosUserSelect
                    style={{ width: 200 }}
                    value={selectedOwner}
                    onChange={(v) => setSelectedOwner(v as string | undefined)}
                  />
                </>
              }
              pagination={false}
              dataSource={filteredOrders}
              columns={[
                { title: '订单号', dataIndex: 'id', width: 140, render: (v: string) => <span className="mg-code">{v}</span> },
                { title: '业务项', dataIndex: 'title', render: (v: string) => <Typography.Text strong>{v}</Typography.Text> },
                { title: '金额', dataIndex: 'amount', width: 130 },
                {
                  title: '状态',
                  dataIndex: 'status',
                  width: 120,
                  render: (status: string) => <DictTag dictCode="order_status" value={status} />,
                },
                { title: '更新时间', dataIndex: 'updatedAt', width: 170 },
              ]}
            />
          ) : null}

          {page === 'reports' ? (
            <Card
              className="mg-card"
              title="报表中心"
              extra={
                <Perm code="demo:export">
                  <Button type="primary">导出报表</Button>
                </Perm>
              }
            >
              <Typography.Paragraph style={{ marginBottom: 8 }}>
                本页面由菜单权限 <span className="mg-code">demo:report</span> 控制访问；右上角「导出报表」按钮由壳内置的{' '}
                <span className="mg-code">&lt;Perm code="demo:export" /&gt;</span> 控制可见性。
              </Typography.Paragraph>
              <Typography.Text type="secondary">
                可在「系统管理 → 角色管理」中取消普通成员的 demo:export 权限，再切换为 Bob 验证按钮自动隐藏。
              </Typography.Text>
            </Card>
          ) : null}
        </AppShell>
      ) : (
        <div style={{ maxWidth: 520, margin: '80px auto', padding: '0 20px' }}>
          <Card className="mg-card" style={{ textAlign: 'center', padding: '16px 8px' }}>
            <Typography.Title level={4} style={{ marginTop: 0 }}>
              mg-design-neo 示例应用
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              请在顶部 DEV 模拟器栏选择一个租户账号，体验 MetaOS 窗口票据登录、多页签、个性化设置与完整系统管理 6 件套。
            </Typography.Paragraph>
            <Button type="primary" onClick={() => void enter('alice')}>
              以租户 A 管理员（Alice）进入
            </Button>
          </Card>
        </div>
      )}
    </div>
  );
}
