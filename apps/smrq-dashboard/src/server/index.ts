import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import {
  createDrizzleRepository, createShell, HttpMetaosClient, sendJson, type ShellError,
} from '@mg-design/server';
import pg from 'pg';
import { smrqManifest } from '../manifest.ts';
import { validateDashboardReport, type DashboardReport } from '../shared/report.ts';
import { createDevMetaos } from './dev-metaos.ts';
import { buildReportWorkbook } from './export.ts';
import { verifyReportChecksum } from './report-security.ts';
import { MemoryReportStore, PostgresReportStore, type ReportStore } from './report-store.ts';

const { Pool } = pg;
const port = Number(process.env.SMRQ_SERVER_PORT || 5192);
const devOrigin = process.env.SMRQ_DEV_ORIGIN || 'http://127.0.0.1:5176';
const shellPool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;
const reportPool = process.env.REPORT_DATABASE_URL
  ? new Pool({ connectionString: process.env.REPORT_DATABASE_URL })
  : shellPool;
const reportStore: ReportStore = reportPool ? new PostgresReportStore(reportPool) : new MemoryReportStore();
if (reportStore instanceof PostgresReportStore) await reportStore.ensure();

const hasMetaosCredentials = Boolean(process.env.METAOS_SERVICE_CLIENT_ID && process.env.METAOS_SERVICE_CLIENT_SECRET);
if (process.env.NODE_ENV === 'production') {
  if (!hasMetaosCredentials) throw new Error('生产环境必须配置真实 MetaOS SERVICE 凭据，禁止本地模拟身份');
  if (!process.env.SMRQ_PUBLISH_TOKEN) throw new Error('生产环境必须配置 SMRQ_PUBLISH_TOKEN');
  if (!reportPool) throw new Error('生产环境必须配置 REPORT_DATABASE_URL 或 DATABASE_URL');
}
const metaos = hasMetaosCredentials
  ? new HttpMetaosClient({
      issuer: process.env.METAOS_ISSUER || 'http://metaos.meta-gravity.com',
      platformBaseUrl: process.env.METAOS_PLATFORM_URL,
      runtimeBaseUrl: process.env.METAOS_RUNTIME_URL || 'http://metaos-runtime.meta-gravity.com',
      serviceClientId: process.env.METAOS_SERVICE_CLIENT_ID!,
      serviceClientSecret: process.env.METAOS_SERVICE_CLIENT_SECRET!,
      oidcClientId: process.env.METAOS_OIDC_CLIENT_ID,
      oidcClientSecret: process.env.METAOS_OIDC_CLIENT_SECRET,
      allowInsecureHttp: process.env.METAOS_ALLOW_INSECURE_HTTP === 'true',
    })
  : createDevMetaos();
const shell = createShell(smrqManifest, metaos, {
  repository: shellPool ? createDrizzleRepository(shellPool) : undefined,
  identity: {
    parentOrigin: process.env.METAOS_PARENT_ORIGIN || devOrigin,
    childOrigin: process.env.METAOS_CHILD_ORIGIN || devOrigin,
  },
});

function cors(res: ServerResponse): void {
  if (process.env.NODE_ENV === 'production') return;
  res.setHeader('Access-Control-Allow-Origin', devOrigin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-TOKEN, X-Trace-Id, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
}
function validPublishToken(req: IncomingMessage): boolean {
  const expected = process.env.SMRQ_PUBLISH_TOKEN || '';
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!expected || !supplied || Buffer.byteLength(expected) !== Buffer.byteLength(supplied)) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}
async function readJson(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error('报表发布包超过 1 MiB 限制');
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
function errorResponse(res: ServerResponse, error: unknown): void {
  const known = error as ShellError;
  const status = known.status || (error instanceof SyntaxError ? 400 : 500);
  sendJson(res, status, { error: known.code || 'report_error', message: known.message || '报表服务异常' });
}

createServer(async (req, res) => {
  cors(res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/smrq/api/report/publish') {
      if (!validPublishToken(req)) { sendJson(res, 401, { error: 'publish_unauthorized', message: '报表发布凭据无效或未配置' }); return; }
      if (!String(req.headers['content-type'] || '').toLowerCase().includes('application/json')) {
        sendJson(res, 415, { error: 'unsupported_media_type', message: '报表发布只接受 application/json' }); return;
      }
      let body: DashboardReport;
      try {
        const input = await readJson(req);
        validateDashboardReport(input);
        verifyReportChecksum(input);
        body = input;
      } catch (error) {
        sendJson(res, 400, { error: 'invalid_report', message: error instanceof Error ? error.message : '报表发布包无效' });
        return;
      }
      await reportStore.publish(body);
      sendJson(res, 201, { published: true, reportId: body.reportId, checksum: body.checksum, publishedAt: body.publishedAt });
      return;
    }
    if (await shell.handleRequest(req, res)) return;
    if (req.method === 'GET' && url.pathname === '/smrq/api/report/current') {
      const { session, user } = await shell.authenticate(req);
      await shell.access.requirePermission(session, user, 'smrq:view');
      sendJson(res, 200, { report: await reportStore.current() });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/smrq/api/report/export') {
      const { session, user } = await shell.authenticate(req);
      await shell.access.requirePermission(session, user, 'smrq:export');
      const report = await reportStore.current();
      if (!report) { sendJson(res, 404, { error: 'report_not_published', message: '尚未发布聚合报表' }); return; }
      const output = await buildReportWorkbook(report);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`扫码入企聚合报表-${report.dataCutoff}.xlsx`)}`,
        'Content-Length': output.length,
      });
      res.end(output);
      return;
    }
    sendJson(res, 404, { error: 'not_found', message: '接口不存在' });
  } catch (error) {
    errorResponse(res, error);
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`smrq report shell http://127.0.0.1:${port}`);
  console.log(`report store: ${reportPool ? 'PostgreSQL aggregate-only' : 'memory aggregate-only'}`);
  if (!process.env.METAOS_SERVICE_CLIENT_ID) console.log('MetaOS: local development identity');
});
