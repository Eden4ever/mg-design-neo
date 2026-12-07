import { createHash } from 'node:crypto';
import { stableReportValue, type DashboardReport } from '../shared/report.ts';

export function checksumForReport(report: Omit<DashboardReport, 'checksum'> | DashboardReport): string {
  const { checksum: _checksum, ...payload } = report as DashboardReport;
  return createHash('sha256').update(stableReportValue(payload)).digest('hex');
}

export function verifyReportChecksum(report: DashboardReport): void {
  if (checksumForReport(report) !== report.checksum) throw new Error('报表校验值不匹配，发布内容可能已被修改');
}
