import * as XLSX from 'xlsx';
import type { DashboardReport } from '../shared/report.ts';

function addSheet(workbook: XLSX.WorkBook, name: string, headers: string[], rows: unknown[][], widths: number[]): void {
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  sheet['!cols'] = widths.map((width) => ({ wch: width }));
  sheet['!freeze'] = { xSplit: 0, ySplit: 1 };
  XLSX.utils.book_append_sheet(workbook, sheet, name);
}

/** 导出内容也只来自聚合报表，不接受任何本地明细数据。 */
export async function buildReportWorkbook(report: DashboardReport): Promise<Buffer> {
  const workbook = XLSX.utils.book_new();
  workbook.Props = { Title: '扫码入企聚合报表', Author: '扫码入企运行分析', CreatedDate: new Date(report.publishedAt) };
  addSheet(workbook, '总览', ['指标', '数值', '单位', '口径'],
    report.overview.map((row) => [row.label, row.value, row.unit, row.note]), [32, 18, 12, 80]);
  addSheet(workbook, '趋势', ['period', 'tasks', 'filed', 'temporary', 'entities', 'jointTasks'],
    report.trends.map((row) => [row.period, row.tasks, row.filed, row.temporary, row.entities, row.jointTasks]), [18, 18, 18, 18, 18, 18]);
  addSheet(workbook, '领域', ['scope', 'domain', 'filed', 'temporary', 'adminTotal', 'nonAdmin', 'total'],
    report.domains.map((row) => [row.scope, row.domain, row.filed, row.temporary, row.adminTotal, row.nonAdmin, row.total]), [14, 24, 18, 18, 18, 18, 18]);
  addSheet(workbook, '地市', ['city', 'registered', 'enterprise', 'individual', 'cooperative', 'coded'],
    report.cities.map((row) => [row.city, row.registered, row.enterprise, row.individual, row.cooperative, row.coded]), [20, 20, 20, 20, 20, 20]);
  addSheet(workbook, '主体负担分布', ['入企次数区间', '经营主体数（聚合）'],
    report.burden.distribution.map((row) => [row.band, row.entities]), [24, 24]);
  addSheet(workbook, '质量风险', ['指标', '数值', '单位', '口径'],
    report.risks.map((row) => [row.label, row.value, row.unit, row.note]), [32, 18, 12, 80]);
  addSheet(workbook, '数据质量', ['检查项', '问题数', '检查总数', '说明'],
    report.quality.map((row) => [row.label, row.missing, row.total, row.note]), [30, 18, 18, 70]);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
