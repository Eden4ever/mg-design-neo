export const REPORT_SCHEMA_VERSION = 1 as const;

export interface ReportMetric {
  code: string;
  label: string;
  value: number | null;
  unit: string;
  note: string;
  status: 'ready' | 'unavailable';
}

export interface TrendPoint {
  period: string;
  tasks: number;
  filed: number;
  temporary: number;
  entities: number;
  jointTasks: number;
}

export interface DomainReport {
  scope: 'all' | 'lead';
  domain: string;
  filed: number;
  temporary: number;
  adminTotal: number;
  nonAdmin: number;
  total: number;
}

export interface CityReport {
  city: string;
  registered: number | null;
  enterprise: number;
  individual: number;
  cooperative: number;
  coded: number;
}

export interface BurdenReport {
  entityCount: number;
  averageTasks: number;
  repeatEntities: number;
  distribution: Array<{ band: '1次' | '2次' | '3—5次' | '5次以上'; entities: number }>;
}

export interface QualityMetric {
  code: string;
  label: string;
  missing: number;
  total: number;
  note: string;
}

export interface DashboardReport {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  reportId: string;
  datasetKey: 'henan-scan-enterprise';
  dataCutoff: string;
  periodStart: string;
  periodEnd: string;
  publishedAt: string;
  checksum: string;
  overview: ReportMetric[];
  trends: TrendPoint[];
  domains: DomainReport[];
  cities: CityReport[];
  burden: BurdenReport;
  risks: ReportMetric[];
  quality: QualityMetric[];
}

const FORBIDDEN_KEYS = new Set([
  'task_id', 'task_no', 'enterprise_task_no', 'company_name', 'social_credit_number',
  'legal_representative_name', 'id_number', 'mobile', 'phone_number', 'contacts',
  'contact_number', 'address', 'address_name', 'feedback_comment', 'feedback_file',
  'original_data', 'law_enforcer_id', 'law_enforcer_name', 'user_id', 'user_name',
  'companyname', 'socialcreditnumber', 'enterprisetaskno', 'lawenforcername', 'legalrepresentativename',
  'phonenumber', 'contactnumber', 'addressname', 'feedbackcomment', 'originaldata',
]);

function assertKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`字段不在聚合报表白名单：${key}`);
}
function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function text(value: unknown, max = 500): boolean {
  return typeof value === 'string' && value.length <= max;
}
function count(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function metric(value: unknown): value is ReportMetric {
  if (!object(value)) return false;
  assertKeys(value, ['code', 'label', 'value', 'unit', 'note', 'status']);
  return text(value.code, 80) && text(value.label, 120) && text(value.unit, 20) && text(value.note, 800)
    && (value.value === null || count(value.value))
    && (value.status === 'ready' || value.status === 'unavailable')
    && (value.status === 'ready' ? value.value !== null : value.value === null);
}
function metricArray(value: unknown, max: number): value is ReportMetric[] {
  return Array.isArray(value) && value.length <= max && value.every(metric);
}
function scanForbidden(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(scanForbidden);
    return;
  }
  if (!object(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) throw new Error(`报表包含禁止发布的原始字段：${key}`);
    scanForbidden(child);
  }
}

/** 云端发布入口的强校验：只接受固定聚合结构，并递归拒绝原始明细字段。 */
export function validateDashboardReport(value: unknown): asserts value is DashboardReport {
  if (!object(value)) throw new Error('报表必须是 JSON 对象');
  scanForbidden(value);
  assertKeys(value, ['schemaVersion', 'reportId', 'datasetKey', 'dataCutoff', 'periodStart', 'periodEnd', 'publishedAt', 'checksum', 'overview', 'trends', 'domains', 'cities', 'burden', 'risks', 'quality']);
  if (value.schemaVersion !== REPORT_SCHEMA_VERSION) throw new Error('报表协议版本不受支持');
  if (!text(value.reportId, 100) || value.datasetKey !== 'henan-scan-enterprise') throw new Error('报表标识无效');
  for (const key of ['dataCutoff', 'periodStart', 'periodEnd']) {
    if (!text(value[key], 10) || !/^\d{4}-\d{2}-\d{2}$/.test(String(value[key]))) throw new Error(`${key} 日期格式无效`);
  }
  if (!text(value.publishedAt, 40) || !Number.isFinite(Date.parse(String(value.publishedAt)))) throw new Error('发布时间无效');
  if (!text(value.checksum, 64) || !/^[a-f0-9]{64}$/.test(String(value.checksum))) throw new Error('报表校验值格式无效');
  if (String(value.periodStart) > String(value.periodEnd) || String(value.periodEnd) >= String(value.dataCutoff)) throw new Error('报表统计周期与截止日期不一致');
  if (!metricArray(value.overview, 30) || !metricArray(value.risks, 30)) throw new Error('总览或风险指标无效');
  if (!Array.isArray(value.trends) || value.trends.length > 120 || !value.trends.every((row) => object(row)
    && text(row.period, 20) && ['tasks', 'filed', 'temporary', 'entities', 'jointTasks'].every((key) => count(row[key])))) {
    throw new Error('趋势报表无效');
  }
  if (!Array.isArray(value.domains) || value.domains.length > 400 || !value.domains.every((row) => object(row)
    && (row.scope === 'all' || row.scope === 'lead') && text(row.domain, 120)
    && ['filed', 'temporary', 'adminTotal', 'nonAdmin', 'total'].every((key) => count(row[key])))) {
    throw new Error('领域报表无效');
  }
  if (!Array.isArray(value.cities) || value.cities.length > 100 || !value.cities.every((row) => object(row)
    && text(row.city, 80) && (row.registered === null || count(row.registered))
    && ['enterprise', 'individual', 'cooperative', 'coded'].every((key) => count(row[key])))) {
    throw new Error('地市报表无效');
  }
  for (const row of value.trends) assertKeys(row, ['period', 'tasks', 'filed', 'temporary', 'entities', 'jointTasks']);
  for (const row of value.domains) assertKeys(row, ['scope', 'domain', 'filed', 'temporary', 'adminTotal', 'nonAdmin', 'total']);
  for (const row of value.cities) assertKeys(row, ['city', 'registered', 'enterprise', 'individual', 'cooperative', 'coded']);
  const burden = value.burden;
  if (!object(burden) || !count(burden.entityCount) || !count(burden.averageTasks) || !count(burden.repeatEntities)
    || !Array.isArray(burden.distribution) || burden.distribution.length !== 4
    || !burden.distribution.every((row) => object(row) && text(row.band, 20) && count(row.entities))) {
    throw new Error('主体负担报表无效');
  }
  assertKeys(burden, ['entityCount', 'averageTasks', 'repeatEntities', 'distribution']);
  const bands = new Set(['1次', '2次', '3—5次', '5次以上']);
  for (const row of burden.distribution) {
    assertKeys(row, ['band', 'entities']);
    if (!bands.has(String(row.band))) throw new Error('主体入企次数区间无效');
  }
  if (!Array.isArray(value.quality) || value.quality.length > 30 || !value.quality.every((row) => object(row)
    && text(row.code, 80) && text(row.label, 120) && text(row.note, 800) && count(row.missing) && count(row.total))) {
    throw new Error('数据质量报表无效');
  }
  for (const row of value.quality) assertKeys(row, ['code', 'label', 'missing', 'total', 'note']);
}

export function stableReportValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableReportValue).join(',')}]`;
  if (object(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableReportValue(value[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
