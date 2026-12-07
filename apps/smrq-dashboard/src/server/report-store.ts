import type { Pool } from 'pg';
import type { DashboardReport } from '../shared/report.ts';

export interface ReportStore {
  current(): Promise<DashboardReport | null>;
  publish(report: DashboardReport): Promise<void>;
}

export class MemoryReportStore implements ReportStore {
  private report: DashboardReport | null = null;
  async current(): Promise<DashboardReport | null> { return this.report; }
  async publish(report: DashboardReport): Promise<void> { this.report = report; }
}

export class PostgresReportStore implements ReportStore {
  private readonly pool: Pool;

  constructor(pool: Pool) { this.pool = pool; }

  async ensure(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS smrq_report_snapshots (
        report_id text PRIMARY KEY,
        dataset_key text NOT NULL,
        data_cutoff date NOT NULL,
        period_start date NOT NULL,
        period_end date NOT NULL,
        published_at timestamptz NOT NULL,
        checksum text NOT NULL,
        is_current boolean NOT NULL DEFAULT true,
        payload jsonb NOT NULL
      );
      CREATE INDEX IF NOT EXISTS smrq_report_current_idx
        ON smrq_report_snapshots (dataset_key, is_current, published_at DESC);
    `);
  }

  async current(): Promise<DashboardReport | null> {
    const result = await this.pool.query<{ payload: DashboardReport }>(
      'SELECT payload FROM smrq_report_snapshots WHERE dataset_key = $1 AND is_current = true LIMIT 1',
      ['henan-scan-enterprise'],
    );
    return result.rows[0]?.payload ?? null;
  }

  async publish(report: DashboardReport): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query<{ checksum: string }>(
        'SELECT checksum FROM smrq_report_snapshots WHERE report_id = $1 FOR UPDATE', [report.reportId],
      );
      if (existing.rows[0] && existing.rows[0].checksum !== report.checksum) {
        throw new Error('同一 reportId 已存在不同内容，发布已拒绝');
      }
      await client.query('UPDATE smrq_report_snapshots SET is_current = false WHERE dataset_key = $1', [report.datasetKey]);
      await client.query(`
        INSERT INTO smrq_report_snapshots
          (report_id, dataset_key, data_cutoff, period_start, period_end, published_at, checksum, is_current, payload)
        VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8::jsonb)
        ON CONFLICT (report_id) DO UPDATE SET is_current = true
      `, [report.reportId, report.datasetKey, report.dataCutoff, report.periodStart, report.periodEnd,
        report.publishedAt, report.checksum, JSON.stringify(report)]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
