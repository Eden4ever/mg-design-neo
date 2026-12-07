import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { validateDashboardReport, stableReportValue, type DashboardReport } from '../src/shared/report.ts';
import { checksumForReport, verifyReportChecksum } from '../src/server/report-security.ts';
import { MemoryReportStore } from '../src/server/report-store.ts';
import { buildReportWorkbook } from '../src/server/export.ts';

function sample(): DashboardReport {
  const unsigned: Omit<DashboardReport, 'checksum'> = {
    schemaVersion: 1, reportId: 'report-1', datasetKey: 'henan-scan-enterprise',
    dataCutoff: '2026-12-01', periodStart: '2025-12-01', periodEnd: '2026-11-30', publishedAt: '2026-12-04T08:00:00.000Z',
    overview: [{ code: 'tasks', label: '入企任务', value: 100, unit: '条', note: '聚合', status: 'ready' }],
    trends: [{ period: '2026-11', tasks: 100, filed: 60, temporary: 30, entities: 80, jointTasks: 4 }],
    domains: [{ scope: 'all', domain: '市场监管', filed: 60, temporary: 30, adminTotal: 90, nonAdmin: 10, total: 100 }],
    cities: [{ city: '某市', registered: 1000, enterprise: 200, individual: 300, cooperative: 20, coded: 520 }],
    burden: { entityCount: 80, averageTasks: 1.25, repeatEntities: 15, distribution: [
      { band: '1次', entities: 65 }, { band: '2次', entities: 10 }, { band: '3—5次', entities: 4 }, { band: '5次以上', entities: 1 },
    ] },
    risks: [{ code: 'feedback', label: '反馈', value: 2, unit: '条', note: '聚合', status: 'ready' }],
    quality: [{ code: 'missing', label: '缺少信用代码', missing: 1, total: 100, note: '聚合' }],
  };
  return { ...unsigned, checksum: checksumForReport(unsigned) };
}

test('合法聚合报表通过协议与校验值验证', () => {
  const report = sample();
  validateDashboardReport(report);
  assert.doesNotThrow(() => verifyReportChecksum(report));
});

test('递归拒绝主体、任务和人员原始字段', () => {
  const report = sample() as DashboardReport & { details?: unknown };
  report.details = [{ company_name: '不应上云的企业' }];
  assert.throws(() => validateDashboardReport(report), /禁止发布/);
});

test('额外字段即使使用驼峰命名也无法绕过白名单', () => {
  const report = sample() as DashboardReport & { extra?: unknown };
  report.extra = { companyName: '不应上云' };
  assert.throws(() => validateDashboardReport(report), /白名单|禁止发布/);
});

test('内容被修改后校验值不匹配', () => {
  const report = sample();
  report.overview[0].value = 101;
  assert.throws(() => verifyReportChecksum(report), /校验值不匹配/);
});

test('稳定序列化不受对象键顺序影响', () => {
  assert.equal(stableReportValue({ b: 2, a: 1 }), stableReportValue({ a: 1, b: 2 }));
});

test('内存报表仓只保存聚合报表并返回当前版本', async () => {
  const store = new MemoryReportStore();
  assert.equal(await store.current(), null);
  const report = sample();
  await store.publish(report);
  assert.equal((await store.current())?.reportId, 'report-1');
});

test('云端服务不配置业务库且没有原始明细接口', async () => {
  const source = await readFile(new URL('../src/server/index.ts', import.meta.url), 'utf8');
  assert.equal(source.includes('enterprise_ys_data'), false);
  assert.equal(source.includes('/api/tasks'), false);
  assert.equal(source.includes('SMRQ_DATABASE_URL'), false);
});

test('聚合 Excel 导出保留七个工作表且不包含原始明细', async () => {
  const output = await buildReportWorkbook(sample());
  const workbook = XLSX.read(output, { type: 'buffer' });
  assert.deepEqual(workbook.SheetNames, ['总览', '趋势', '领域', '地市', '主体负担分布', '质量风险', '数据质量']);
  assert.equal(workbook.Sheets['总览']['A2'].v, '入企任务');
  assert.equal(JSON.stringify(workbook).includes('不应上云'), false);
});
