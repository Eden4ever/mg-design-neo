import { createServer } from 'node:http';
import { sendJson, type ShellError } from '@mg-design/server';
import { demoShell } from './manifest.ts';

const shell = demoShell({
  identity: {
    parentOrigin: process.env.METAOS_PARENT_ORIGIN || 'http://metaos.meta-gravity.com',
    childOrigin: process.env.METAOS_CHILD_ORIGIN || 'http://127.0.0.1:5174',
  },
});
const port = 5190;

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:5174');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-TOKEN, X-Trace-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // 1. 公共壳自动接管全部认证、租户用户/角色/权限树、字典与审计日志接口
  if (await shell.handleRequest(req, res)) return;

  // 2. 应用自己的业务接口：校验本地会话与权限后，在后端通过 shell.callRuntime 委托调用数据中台
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && (url.pathname === '/demo/api/datasources' || url.pathname === '/api/datasources')) {
    try {
      const { session, user } = await shell.authenticate(req);
      await shell.access.requirePermission(session, user, 'demo:view');
      const result = await shell.callRuntime(session.id, {
        targetApplication: 'data-governance',
        method: 'GET',
        path: '/integration/metaos/datasources',
        query: {
          name: url.searchParams.get('name') || undefined,
          pageNum: url.searchParams.get('pageNum') || '1',
          pageSize: url.searchParams.get('pageSize') || '20',
        },
      });
      sendJson(res, 200, result.data);
      return;
    } catch (error) {
      const known = error as ShellError;
      sendJson(res, known.status || 500, {
        error: known.code || 'internal_error',
        message: known.message,
      });
      return;
    }
  }

  sendJson(res, 404, { error: 'not_found', message: '接口不存在' });
}).listen(port, '127.0.0.1', () => {
  console.log(`demo shell http://127.0.0.1:${port}`);
});
