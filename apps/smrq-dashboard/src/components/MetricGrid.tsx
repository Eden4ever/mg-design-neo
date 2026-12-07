import { Card, Tag } from 'antd';
import type { ReportMetric } from '../shared/report.ts';

const number = (value: number | null): string => value === null ? '待接入' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });

export function MetricGrid({ metrics, compact = false }: { metrics: ReportMetric[]; compact?: boolean }) {
  return (
    <div className={`smrq-metric-grid ${compact ? 'compact' : ''}`}>
      {metrics.map((metric) => (
        <Card className="mg-card smrq-metric" key={metric.code} size="small">
          <div className="smrq-metric-label">{metric.label}</div>
          <div className="smrq-metric-value">{number(metric.value)}{metric.value === null ? null : <span>{metric.unit}</span>}</div>
          <div className="smrq-metric-note" title={metric.note}>{metric.note}</div>
          {metric.status === 'unavailable' ? <Tag className="smrq-metric-tag">待接入</Tag> : null}
        </Card>
      ))}
    </div>
  );
}
