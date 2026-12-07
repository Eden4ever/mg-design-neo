import { Alert, Card, Progress, Table, Tag, Typography } from 'antd';
import type { EChartsOption } from 'echarts/dist/echarts.esm.mjs';
import { Chart } from '../components/Chart.tsx';
import { MetricGrid } from '../components/MetricGrid.tsx';
import type { DashboardFilters } from '../components/FilterBar.tsx';
import type { DashboardReport, DomainReport, ReportMetric, TrendPoint } from '../shared/report.ts';

interface PageProps {
  report: DashboardReport;
  filters: DashboardFilters;
  onFiltersChange: (next: DashboardFilters) => void;
}
const colors = ['#2878d0', '#1d9372', '#e59538', '#25a8b5', '#677ab5'];
const trends = (report: DashboardReport, filters: DashboardFilters): TrendPoint[] => report.trends.slice(-Number(filters.months));
const domains = (report: DashboardReport, filters: DashboardFilters): DomainReport[] => report.domains
  .filter((row) => row.scope === filters.scope && (filters.domain === 'all' || row.domain === filters.domain));
const cities = (report: DashboardReport, filters: DashboardFilters) => report.cities
  .filter((row) => filters.city === 'all' || row.city === filters.city);
const metric = (code: string, label: string, value: number, unit: string, note: string): ReportMetric => ({ code, label, value, unit, note, status: 'ready' });
const sum = <T,>(rows: T[], pick: (row: T) => number): number => rows.reduce((total, row) => total + pick(row), 0);

function trendOption(rows: TrendPoint[]): EChartsOption {
  return {
    color: colors,
    tooltip: { trigger: 'axis' },
    legend: { top: 0, data: ['入企任务', '报备入企', '临时入企', '涉及主体', '联合入企'] },
    grid: { left: 56, right: 20, top: 44, bottom: 34 },
    xAxis: { type: 'category', data: rows.map((row) => row.period), axisTick: { show: false } },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: '#8494a522' } } },
    series: [
      ['入企任务', 'tasks'], ['报备入企', 'filed'], ['临时入企', 'temporary'], ['涉及主体', 'entities'], ['联合入企', 'jointTasks'],
    ].map(([name, key]) => ({ name, type: 'line', smooth: true, symbolSize: 6, data: rows.map((row) => row[key as keyof TrendPoint]) })),
  };
}
function rankOption(rows: Array<{ name: string; value: number }>, unit: string): EChartsOption {
  const data = rows.slice(0, 12).reverse();
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (value: unknown) => `${Number(value).toLocaleString('zh-CN')} ${unit}` },
    grid: { left: 110, right: 38, top: 14, bottom: 28 },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: '#8494a522' } } },
    yAxis: { type: 'category', data: data.map((row) => row.name), axisTick: { show: false } },
    series: [{ type: 'bar', barMaxWidth: 18, itemStyle: { color: '#2878d0', borderRadius: [0, 4, 4, 0] }, data: data.map((row) => row.value) }],
  };
}
function DomainChart({ report, filters, onFiltersChange }: PageProps) {
  const rows = domains(report, filters).sort((a, b) => b.total - a.total);
  return <Chart label="系统领域任务量聚合图" option={rankOption(rows.map((row) => ({ name: row.domain, value: row.total })), '条')} onSelect={(domain) => onFiltersChange({ ...filters, domain })} />;
}
function CityChart({ report, filters, onFiltersChange }: PageProps) {
  const rows = cities(report, filters).filter((row) => row.city !== '河南省').sort((a, b) => b.coded - a.coded);
  return <Chart label="地市赋码经营主体聚合图" option={rankOption(rows.map((row) => ({ name: row.city, value: row.coded })), '家')} onSelect={(city) => onFiltersChange({ ...filters, city })} />;
}
function SubmissionPie({ report, filters }: { report: DashboardReport; filters: DashboardFilters }) {
  const rows = trends(report, filters);
  const filed = sum(rows, (row) => row.filed);
  const temporary = sum(rows, (row) => row.temporary);
  const other = Math.max(0, sum(rows, (row) => row.tasks) - filed - temporary);
  const option: EChartsOption = {
    color: [colors[0], colors[3], '#b9c4cf'], tooltip: { trigger: 'item' },
    legend: { bottom: 0 }, series: [{ type: 'pie', radius: ['48%', '70%'], center: ['50%', '44%'], label: { formatter: '{b}\n{d}%' }, data: [
      { name: '报备入企', value: filed }, { name: '临时入企', value: temporary }, { name: '其他／未填', value: other },
    ] }],
  };
  return <Chart label="提交类型聚合构成" option={option} height={300} />;
}

export function OverviewPage(props: PageProps) {
  const { report } = props;
  return <>
    <Alert type="info" showIcon message={`聚合报表截止 ${report.dataCutoff}，发布于 ${new Date(report.publishedAt).toLocaleString('zh-CN')}`} description="云端仅保存聚合结果。领域分类合计不等于全库去重任务数，河南省合计不再与地市行相加。" />
    <MetricGrid metrics={report.overview.slice(0, 6)} />
    <div className="smrq-grid two"><Card className="mg-card" title="入企任务月度趋势"><Chart label="入企任务月度聚合趋势" option={trendOption(trends(report, props.filters))} height={350} /></Card><Card className="mg-card" title="系统领域任务量排名" extra={<Tag>聚合</Tag>}><DomainChart {...props} /></Card></div>
    <div className="smrq-grid two"><Card className="mg-card" title="提交类型构成"><SubmissionPie report={report} filters={props.filters} /></Card><Card className="mg-card" title="质量风险聚合"><MetricGrid metrics={report.risks.slice(0, 3)} compact /></Card></div>
  </>;
}

export function OperationPage(props: PageProps) {
  return <>
    <div className="smrq-grid two"><Card className="mg-card" title="任务与主体趋势"><Chart label="运行分析聚合趋势" option={trendOption(trends(props.report, props.filters))} height={360} /></Card><Card className="mg-card" title="地市赋码经营主体"><CityChart {...props} /></Card></div>
    <div className="smrq-grid two"><Card className="mg-card" title="系统领域任务统计"><DomainChart {...props} /></Card><Card className="mg-card" title="当前聚合维度"><DimensionSummary {...props} /></Card></div>
  </>;
}

function DimensionSummary({ report, filters }: PageProps) {
  const domainRows = domains(report, filters);
  const cityRows = cities(report, filters);
  return <div className="smrq-dimension-summary">
    <Typography.Title level={5}>{filters.domain === 'all' ? '全部已发布领域' : filters.domain}</Typography.Title>
    <p>领域分类任务量：{sum(domainRows, (row) => row.total).toLocaleString('zh-CN')} 条</p>
    <p>行政检查分类量：{sum(domainRows, (row) => row.adminTotal).toLocaleString('zh-CN')} 条</p>
    <p>非行政检查分类量：{sum(domainRows, (row) => row.nonAdmin).toLocaleString('zh-CN')} 条</p>
    <Typography.Title level={5}>{filters.city === 'all' ? '全部已发布地区' : filters.city}</Typography.Title>
    <p>赋码主体聚合量：{sum(cityRows.filter((row) => row.city !== '河南省'), (row) => row.coded).toLocaleString('zh-CN')} 家</p>
    <Typography.Text type="secondary">该摘要只对当前已发布行求和，不代表跨维度重新计算，也不支持查询原始任务。</Typography.Text>
  </div>;
}

export function BurdenPage({ report }: PageProps) {
  const burden = report.burden;
  const metrics = [
    metric('entity_count', '涉及经营主体', burden.entityCount, '家', '本地按信用代码去重后仅发布总数'),
    metric('average_tasks', '户均入企次数', burden.averageTasks, '次／家', '任务数与去重主体数之比'),
    metric('repeat_entities', '重复入企主体', burden.repeatEntities, '家', '周期内存在两次及以上入企任务的主体数量'),
  ];
  const option: EChartsOption = {
    tooltip: { trigger: 'axis' }, grid: { left: 56, right: 24, top: 30, bottom: 36 },
    xAxis: { type: 'category', data: burden.distribution.map((row) => row.band) },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: '#8494a522' } } },
    series: [{ type: 'bar', barMaxWidth: 54, itemStyle: { color: '#2878d0', borderRadius: [5, 5, 0, 0] }, data: burden.distribution.map((row) => row.entities) }],
  };
  return <>
    <Alert type="success" showIcon message="云端仅展示主体数量与次数分布，不发布主体名称、信用代码或高频主体清单。" />
    <MetricGrid metrics={metrics} />
    <div className="smrq-grid two"><Card className="mg-card" title="主体入企次数分布"><Chart label="主体入企次数聚合分布" option={option} /></Card><Card className="mg-card" title="聚合分布明细"><Table rowKey="band" pagination={false} dataSource={burden.distribution} columns={[{ title: '入企次数区间', dataIndex: 'band' }, { title: '经营主体数（家）', dataIndex: 'entities', align: 'right', render: (value: number) => value.toLocaleString('zh-CN') }]} /></Card></div>
  </>;
}

export function RiskPage({ report }: PageProps) {
  return <>
    <Alert type="warning" showIcon message="质量风险页只展示风险指标聚合值，不提供任务编号、反馈原文、附件或经营主体明细。" />
    <MetricGrid metrics={report.risks} />
    <Card className="mg-card" title="风险指标说明"><Table rowKey="code" pagination={false} dataSource={report.risks} columns={[
      { title: '指标', dataIndex: 'label' }, { title: '聚合值', dataIndex: 'value', align: 'right', render: (value: number | null, row: ReportMetric) => value === null ? '待接入' : `${value.toLocaleString('zh-CN')} ${row.unit}` },
      { title: '状态', dataIndex: 'status', render: (value: string) => <Tag color={value === 'ready' ? 'green' : 'default'}>{value === 'ready' ? '已发布' : '待接入'}</Tag> },
      { title: '统计口径', dataIndex: 'note', width: '45%' },
    ]} /></Card>
  </>;
}

export function QualityPage({ report }: PageProps) {
  return <>
    <Alert type="info" showIcon message="数据质量页只发布问题数量、检查总量和比例；问题记录保留在本地治理环境。" />
    <div className="smrq-quality-grid">{report.quality.map((row) => {
      const valid = row.total > 0 ? Math.max(0, 100 - row.missing / row.total * 100) : 0;
      return <Card className="mg-card" key={row.code}><div className="smrq-quality-title">{row.label}</div><Progress percent={Number(valid.toFixed(2))} status={valid < 95 ? 'exception' : 'normal'} /><p>问题数：{row.missing.toLocaleString('zh-CN')} / {row.total.toLocaleString('zh-CN')}</p><Typography.Text type="secondary">{row.note}</Typography.Text></Card>;
    })}</div>
  </>;
}
