import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import pg from 'pg';
import { REPORT_SCHEMA_VERSION, validateDashboardReport, type DashboardReport, type ReportMetric } from '../shared/report.ts';
import { checksumForReport, verifyReportChecksum } from '../server/report-security.ts';

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.SMRQ_DATABASE_URL || undefined,
  host: process.env.SMRQ_DATABASE_URL ? undefined : process.env.PGHOST || '/tmp',
  database: process.env.SMRQ_DATABASE_URL ? undefined : process.env.SMRQ_DATABASE || 'enterprise_ys_data',
  user: process.env.SMRQ_DATABASE_URL ? undefined : process.env.PGUSER,
  statement_timeout: 120_000,
});
const number = (value: unknown): number => Number(value || 0);
const metric = (code: string, label: string, value: unknown, unit: string, note: string): ReportMetric => ({
  code, label, value: value === null || value === undefined ? null : number(value), unit, note,
  status: value === null || value === undefined ? 'unavailable' : 'ready',
});

async function buildReport(): Promise<DashboardReport> {
  const snapshot = await pool.query<{ refreshed_at: Date; cutoff: string }>(
    'SELECT refreshed_at, cutoff::text FROM dashboard_snapshot WHERE id = 1',
  );
  if (!snapshot.rows[0]) throw new Error('本地库尚无 dashboard_snapshot，请先在本地生成统计快照');
  const cutoff = snapshot.rows[0].cutoff.slice(0, 10);
  const [overview, trends, domains, cities, burden, taskStats, feedback] = await Promise.all([
    pool.query('SELECT name, value, unit, note FROM dashboard_snapshot_overview ORDER BY seq'),
    pool.query(`
      WITH entered AS (
        SELECT t.* FROM enterprise_task t
        WHERE t.status IN (1,2,3) AND t.enterprise_time IS NOT NULL
          AND t.enterprise_time >= date_trunc('month', $1::date - interval '12 months')
          AND t.enterprise_time < $1::date AND t.del_flag IS DISTINCT FROM 'Y'
      )
      SELECT to_char(date_trunc('month', enterprise_time), 'YYYY-MM') AS period,
        count(*) AS tasks,
        count(*) FILTER (WHERE submit_type = 0) AS filed,
        count(*) FILTER (WHERE submit_type = 1) AS temporary,
        count(DISTINCT NULLIF(btrim(social_credit_number), '')) AS entities,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM enterprise_task_dept d
          WHERE d.enterprise_task_no = entered.enterprise_task_no AND d.dept_type = 2 AND d.del_flag IS DISTINCT FROM 'Y'
        )) AS joint_tasks
      FROM entered GROUP BY 1 ORDER BY 1
    `, [cutoff]),
    pool.query(`
      SELECT scope, domain, filed, temporary, admin_total, non_admin, total
      FROM dashboard_snapshot_domain ORDER BY scope, sort, domain
    `),
    pool.query(`
      SELECT city, registered, enterprise, individual, cooperative, coded
      FROM dashboard_snapshot_city ORDER BY seq
    `),
    pool.query(`
      WITH entered AS (
        SELECT social_credit_number FROM enterprise_task t
        WHERE t.status IN (1,2,3) AND t.enterprise_time IS NOT NULL AND t.enterprise_time < $1::date
          AND t.del_flag IS DISTINCT FROM 'Y' AND btrim(coalesce(t.social_credit_number, '')) <> ''
      ), per_entity AS (
        SELECT social_credit_number, count(*) AS visits FROM entered GROUP BY social_credit_number
      )
      SELECT count(*) AS entity_count, coalesce(avg(visits), 0) AS average_tasks,
        count(*) FILTER (WHERE visits > 1) AS repeat_entities,
        count(*) FILTER (WHERE visits = 1) AS once,
        count(*) FILTER (WHERE visits = 2) AS twice,
        count(*) FILTER (WHERE visits BETWEEN 3 AND 5) AS three_to_five,
        count(*) FILTER (WHERE visits > 5) AS over_five
      FROM per_entity
    `, [cutoff]),
    pool.query(`
      SELECT count(*) AS total,
        count(*) FILTER (WHERE btrim(coalesce(social_credit_number, '')) = '') AS missing_credit,
        count(*) FILTER (WHERE btrim(coalesce(original_dept_code, '')) = '') AS missing_department,
        count(*) FILTER (WHERE enterprise_end_time IS NULL) AS missing_end_time,
        count(appraise_time) AS appraised
      FROM enterprise_task t
      WHERE t.status IN (1,2,3) AND t.enterprise_time IS NOT NULL AND t.enterprise_time < $1::date
        AND t.del_flag IS DISTINCT FROM 'Y'
    `, [cutoff]),
    pool.query(`SELECT count(*) AS total FROM enterprise_feedback WHERE del_flag IS DISTINCT FROM 'Y'`),
  ]);
  const burdenRow = burden.rows[0];
  const stats = taskStats.rows[0];
  const firstPeriod = trends.rows[0]?.period ? `${trends.rows[0].period}-01` : `${cutoff.slice(0, 4)}-01-01`;
  const end = new Date(`${cutoff}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() - 1);
  const unsigned: Omit<DashboardReport, 'checksum'> = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    reportId: randomUUID(),
    datasetKey: 'henan-scan-enterprise',
    dataCutoff: cutoff,
    periodStart: firstPeriod,
    periodEnd: end.toISOString().slice(0, 10),
    publishedAt: new Date().toISOString(),
    overview: overview.rows.map((row) => metric(
      `overview_${row.name}`, row.name, row.value, row.unit, row.note || '本地聚合报表',
    )),
    trends: trends.rows.map((row) => ({
      period: row.period, tasks: number(row.tasks), filed: number(row.filed), temporary: number(row.temporary),
      entities: number(row.entities), jointTasks: number(row.joint_tasks),
    })),
    domains: domains.rows.map((row) => ({
      scope: row.scope, domain: row.domain, filed: number(row.filed), temporary: number(row.temporary),
      adminTotal: number(row.admin_total), nonAdmin: number(row.non_admin), total: number(row.total),
    })),
    cities: cities.rows.map((row) => ({
      city: row.city, registered: row.registered === null ? null : number(row.registered),
      enterprise: number(row.enterprise), individual: number(row.individual),
      cooperative: number(row.cooperative), coded: number(row.coded),
    })),
    burden: {
      entityCount: number(burdenRow.entity_count), averageTasks: Number(number(burdenRow.average_tasks).toFixed(4)),
      repeatEntities: number(burdenRow.repeat_entities),
      distribution: [
        { band: '1次', entities: number(burdenRow.once) }, { band: '2次', entities: number(burdenRow.twice) },
        { band: '3—5次', entities: number(burdenRow.three_to_five) }, { band: '5次以上', entities: number(burdenRow.over_five) },
      ],
    },
    risks: [
      metric('feedback_total', '企业反馈问题', feedback.rows[0].total, '条', '本地有效企业反馈记录的聚合数量'),
      metric('appraised_tasks', '已评价任务', stats.appraised, '条', '已入企任务中填写评价时间的聚合数量'),
      metric('entered_tasks_local', '本地已入企任务', stats.total, '条', '本地业务库按已入企口径聚合，可能与线上总览口径不同'),
    ],
    quality: [
      { code: 'missing_credit', label: '缺少统一社会信用代码', missing: number(stats.missing_credit), total: number(stats.total), note: '已入企任务中信用代码为空的任务数' },
      { code: 'missing_department', label: '缺少原牵头部门编码', missing: number(stats.missing_department), total: number(stats.total), note: '已入企任务中原牵头部门编码为空的任务数' },
      { code: 'missing_end_time', label: '缺少实际入企结束时间', missing: number(stats.missing_end_time), total: number(stats.total), note: '已入企任务中实际结束时间为空的任务数' },
    ],
  };
  return { ...unsigned, checksum: checksumForReport(unsigned) };
}

try {
  const report = await buildReport();
  validateDashboardReport(report);
  verifyReportChecksum(report);
  if (process.env.SMRQ_REPORT_OUT) await writeFile(process.env.SMRQ_REPORT_OUT, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({
    reportId: report.reportId, checksum: report.checksum, cutoff: report.dataCutoff,
    aggregateCounts: { overview: report.overview.length, trends: report.trends.length, domains: report.domains.length, cities: report.cities.length },
  }, null, 2));
  if (process.env.SMRQ_DRY_RUN !== '1') {
    const endpoint = process.env.SMRQ_REPORT_ENDPOINT;
    const token = process.env.SMRQ_PUBLISH_TOKEN;
    if (!endpoint || !token) throw new Error('发布需要 SMRQ_REPORT_ENDPOINT 和 SMRQ_PUBLISH_TOKEN');
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(report), signal: AbortSignal.timeout(30_000),
    });
    const result = await response.json() as { message?: string };
    if (!response.ok) throw new Error(result.message || `报表发布失败：HTTP ${response.status}`);
    console.log(`聚合报表已发布：${report.reportId}`);
  }
} finally {
  await pool.end();
}
