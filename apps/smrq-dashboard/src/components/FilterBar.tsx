import { Select, Space, Typography } from 'antd';

export interface DashboardFilters {
  months: '6' | '12';
  scope: 'all' | 'lead';
  domain: string;
  city: string;
}

export function FilterBar({ filters, domains, cities, onChange }: {
  filters: DashboardFilters;
  domains: string[];
  cities: string[];
  onChange: (next: DashboardFilters) => void;
}) {
  return (
    <div className="smrq-filter-bar">
      <Space size={12} wrap>
        <span className="smrq-filter-item"><Typography.Text type="secondary">趋势范围</Typography.Text><Select size="small" value={filters.months} onChange={(months) => onChange({ ...filters, months })} options={[{ value: '6', label: '近 6 个月' }, { value: '12', label: '近 12 个月' }]} /></span>
        <span className="smrq-filter-item"><Typography.Text type="secondary">领域口径</Typography.Text><Select size="small" value={filters.scope} onChange={(scope) => onChange({ ...filters, scope, domain: 'all' })} options={[{ value: 'all', label: '全部入企部门' }, { value: 'lead', label: '牵头部门' }]} /></span>
        <span className="smrq-filter-item"><Typography.Text type="secondary">系统领域</Typography.Text><Select size="small" showSearch value={filters.domain} onChange={(domain) => onChange({ ...filters, domain })} options={[{ value: 'all', label: '全部领域' }, ...domains.map((value) => ({ value, label: value }))]} /></span>
        <span className="smrq-filter-item"><Typography.Text type="secondary">地区</Typography.Text><Select size="small" showSearch value={filters.city} onChange={(city) => onChange({ ...filters, city })} options={[{ value: 'all', label: '全部地区' }, ...cities.map((value) => ({ value, label: value }))]} /></span>
      </Space>
      <Typography.Text type="secondary" className="smrq-filter-note">筛选只切换已发布的聚合维度，不查询本地业务库</Typography.Text>
    </div>
  );
}
