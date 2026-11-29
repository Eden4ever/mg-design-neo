import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fmtYuan, fmtNum } from '@mg/shell';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(APP, 'dist');

test('fmtYuan：优先使用后端给的人民币字符串', () => {
  assert.equal(fmtYuan(1234000, '1.234'), '¥ 1.234');
  assert.equal(fmtYuan(1234000), '¥ 1.23');
  assert.equal(fmtYuan(300), '¥ 0.0003');
  assert.equal(fmtYuan(0), '¥ 0.00');
});

test('fmtNum：千分位', () => {
  assert.equal(fmtNum(1234567), '1,234,567');
  assert.equal(fmtNum(null), '0');
});

test('构建产物：单文件、结构完整', () => {
  const main = join(DIST, 'index.html');
  const launch = join(DIST, 'embedded/launch/index.html');
  assert.ok(existsSync(main), '缺少 dist/index.html，请先 npm run build');
  assert.ok(existsSync(launch), '缺少 dist/embedded/launch/index.html');

  // 每个页面的体积下限不同：主界面含 Element Plus，启动页只含 Vue
  const pages = [
    { name: 'index.html', file: main, minBytes: 500 * 1024 },
    { name: 'embedded/launch/index.html', file: launch, minBytes: 40 * 1024 },
  ];

  for (const { name, file, minBytes } of pages) {
    const html = readFileSync(file, 'utf8');
    assert.ok(html.trimEnd().endsWith('</html>'), `${name} 应以 </html> 结尾`);
    assert.ok(!/<script[^>]+src=/i.test(html), `${name} 不应外链脚本（单文件约束）`);
    assert.ok(!/<link[^>]+rel=["']stylesheet/i.test(html), `${name} 不应外链样式（单文件约束）`);
    assert.ok(html.length > minBytes, `${name} 体积异常（${html.length} B，期望 > ${minBytes} B）`);
  }

  assert.ok(readFileSync(main, 'utf8').includes('Token One'), '主界面应包含应用名');
});
