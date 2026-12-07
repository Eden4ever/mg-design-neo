import { AppShell, EmbeddedLaunch, loadShellSession, type ShellSession } from '@mg-design/ui';
import { Alert, Button, Card, Empty, Modal, Result, Space, Spin, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE, exportCurrentReport, fetchCurrentReport } from './api.ts';
import { FilterBar, type DashboardFilters } from './components/FilterBar.tsx';
import {
  BurdenPage, OperationPage, OverviewPage, QualityPage, RiskPage,
} from './pages/DashboardPages.tsx';
import type { DashboardReport } from './shared/report.ts';
import './smrq-dashboard.css';

const BUSINESS_PAGES = new Set(['overview', 'operation', 'burden', 'risk', 'quality']);
const DEFAULT_FILTERS: DashboardFilters = { months: '12', scope: 'all', domain: 'all', city: 'all' };

export function App() {
  if (typeof window !== 'undefined' && window.location.pathname.endsWith('/embedded/launch')) {
    return <EmbeddedLaunch title="扫码入企运行分析" basePath={API_BASE} parentOrigin={window.location.origin} redirectTo="/" />;
  }
  const [session, setSession] = useState<ShellSession | null>(null);
  const [sessionError, setSessionError] = useState('');
  const [page, setPage] = useState('overview');
  const [report, setReport] = useState<DashboardReport | null>(null);
  const [reportLoaded, setReportLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [filters, setFilters] = useState<DashboardFilters>(DEFAULT_FILTERS);
  const [definitionsOpen, setDefinitionsOpen] = useState(false);

  const refreshSession = useCallback(async () => {
    try {
      const next = await loadShellSession(API_BASE);
      setSession(next);
      setSessionError('');
      setPage((current) => next.menus.some((menu) => menu.key === current) ? current : next.menus[0]?.key || 'overview');
    } catch (cause) {
      setSession(null);
      setSessionError(cause instanceof Error ? cause.message : '会话加载失败');
    }
  }, []);
  const reloadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setReport(await fetchCurrentReport()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '聚合报表加载失败'); }
    finally { setReportLoaded(true); setLoading(false); }
  }, []);

  useEffect(() => { void refreshSession(); }, [refreshSession]);
  useEffect(() => { if (session && BUSINESS_PAGES.has(page)) void reloadReport(); }, [session, page, reloadReport]);

  async function enterLocal(): Promise<void> {
    setSessionError('');
    const response = await fetch(`${API_BASE}/shell/sso/exchange`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: 'local-admin', nonce: 'nonce-local-admin' }),
    });
    const result = await response.json().catch(() => ({})) as { message?: string };
    if (!response.ok) { setSessionError(result.message || '进入失败'); return; }
    await refreshSession();
  }
  async function downloadReport(): Promise<void> {
    setExporting(true); setError('');
    try { await exportCurrentReport(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '导出失败'); }
    finally { setExporting(false); }
  }

  const domains = useMemo(() => Array.from(new Set(report?.domains.filter((row) => row.scope === filters.scope).map((row) => row.domain) || [])).sort(), [report, filters.scope]);
  const cities = useMemo(() => Array.from(new Set(report?.cities.map((row) => row.city) || [])), [report]);
  const pageProps = report ? { report, filters, onFiltersChange: setFilters } : null;

  if (!session) {
    return <main className="smrq-login"><Card className="mg-card">
      <Typography.Title level={3}>扫码入企运行分析</Typography.Title>
      <Typography.Paragraph type="secondary">公共壳认证 · 云端仅访问聚合报表</Typography.Paragraph>
      {sessionError ? <Alert type="info" message={sessionError} showIcon /> : null}
      {import.meta.env.DEV ? <Button type="primary" size="large" onClick={() => void enterLocal()}>进入本地报表演示</Button> : <Result status="403" title="请从 MetaOS 平台进入" subTitle={sessionError || '当前浏览器没有有效应用会话'} />}
      <Typography.Paragraph type="secondary" className="smrq-login-note">原始业务数据保留在本地。首次使用请先由本地发布器推送聚合报表。</Typography.Paragraph>
    </Card></main>;
  }

  return <AppShell
    title="扫码入企运行分析"
    basePath={API_BASE}
    session={session}
    onRefreshSession={refreshSession}
    activeKey={page}
    onSelect={setPage}
    defaultPreferences={{ navMode: 'side', primaryColor: '#2878d0' }}
    onLogout={() => { setSession(null); setReport(null); }}
    onSessionExpired={() => { setSession(null); setSessionError('宿主会话已失效，请重新打开应用'); }}
  >
    {BUSINESS_PAGES.has(page) ? <div className="smrq-report-root">
      <div className="smrq-report-toolbar">
        <div><Typography.Title level={4}>聚合报表看板</Typography.Title><Typography.Text type="secondary">原始数据不上云 · 当前报表版本 {report?.reportId.slice(0, 8) || '未发布'}</Typography.Text></div>
        <Space wrap>
          <Button onClick={() => setDefinitionsOpen(true)}>口径说明</Button>
          <Button onClick={() => void reloadReport()} loading={loading}>重新读取报表</Button>
          {session.permissions.includes('smrq:export') ? <Button type="primary" onClick={() => void downloadReport()} loading={exporting} disabled={!report}>导出聚合报表</Button> : null}
        </Space>
      </div>
      {error ? <Alert type="error" showIcon message={error} closable onClose={() => setError('')} /> : null}
      {loading && !reportLoaded ? <div className="smrq-loading"><Space><Spin size="large" /><Typography.Text type="secondary">正在读取聚合报表</Typography.Text></Space></div> : null}
      {!loading && reportLoaded && !report ? <Card className="mg-card"><Empty description="云端尚未发布聚合报表"><Typography.Paragraph type="secondary">请在本地运行报表发布器。云端不会连接 enterprise_ys_data，也不提供原始任务明细接口。</Typography.Paragraph><Button onClick={() => void reloadReport()}>重新检查</Button></Empty></Card> : null}
      {pageProps ? <>
        <FilterBar filters={filters} domains={domains} cities={cities} onChange={setFilters} />
        {page === 'overview' ? <OverviewPage {...pageProps} /> : null}
        {page === 'operation' ? <OperationPage {...pageProps} /> : null}
        {page === 'burden' ? <BurdenPage {...pageProps} /> : null}
        {page === 'risk' ? <RiskPage {...pageProps} /> : null}
        {page === 'quality' ? <QualityPage {...pageProps} /> : null}
      </> : null}
      <Modal title="聚合报表口径" open={definitionsOpen} footer={null} onCancel={() => setDefinitionsOpen(false)}>
        <p><strong>数据边界：</strong>云端仅接收本地发布的聚合报表，不连接业务数据库。</p>
        <p><strong>已入企任务：</strong>任务状态为 1、2、3，实际入企时间早于业务截止日期，并排除逻辑删除记录。</p>
        <p><strong>领域统计：</strong>同一任务可能因参与部门映射进入多个领域，领域合计不能作为全库去重任务数。</p>
        <p><strong>地市统计：</strong>河南省行是合计，不能与省本级及地市行再次相加。</p>
        <p><strong>主体负担：</strong>只发布去重主体数、重复主体数和次数分布，不发布主体身份。</p>
        <p><strong>导出：</strong>Excel 与页面使用同一份已发布聚合报表。</p>
      </Modal>
    </div> : null}
  </AppShell>;
}
