import assert from 'node:assert/strict';
import test from 'node:test';
import { shellSchema } from '@mg-design/server';
import { demoShell } from '../../../apps/demo/src/manifest.ts';

test('首位用户成为租户管理员，第二个租户互不影响，且 Session ID 密码学随机不可预测', async () => {
  const shell = demoShell();
  const first = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const second = await shell.identity.exchangeLaunchTicket('bob', 'nonce-bob');
  const otherTenant = await shell.identity.exchangeLaunchTicket('tenant-b-cindy', 'nonce-tenant-b-cindy');

  assert.equal(first.firstAdmin, true);
  assert.equal(first.user.tenantAdmin, true);
  assert.equal(second.user.tenantAdmin, false);
  assert.equal(otherTenant.user.tenantAdmin, true);
  assert.deepEqual(
    (await shell.access.usersIn('tenant-a')).map((user) => user.username),
    ['alice', 'bob'],
  );
  assert.deepEqual(
    (await shell.access.usersIn('tenant-b')).map((user) => user.username),
    ['tenant-b-cindy'],
  );

  assert.match(first.session.id, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.session.id, second.session.id);
});

test('壳自动注入完整系统管理 6 件套菜单，普通成员不可见且不能越权管理其他租户', async () => {
  const shell = demoShell();
  const admin = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const member = await shell.identity.exchangeLaunchTicket('bob', 'nonce-bob');
  const otherAdmin = await shell.identity.exchangeLaunchTicket('tenant-b-cindy', 'nonce-tenant-b-cindy');

  assert.deepEqual(
    (await shell.access.menusOf(member.user)).map((menu) => menu.key),
    ['home', 'business', 'orders', 'reports'],
  );
  assert.deepEqual(
    (await shell.access.menusOf(admin.user)).map((menu) => menu.key),
    [
      'home',
      'business',
      'orders',
      'reports',
      'system',
      'system:users',
      'system:roles',
      'system:menus',
      'system:dicts',
      'system:settings',
      'system:audits',
    ],
  );
  await assert.rejects(() => shell.access.setTenantAdmin(member.user, admin.user.id, false), /需要租户管理员/);
  await assert.rejects(() => shell.access.setTenantAdmin(admin.user, otherAdmin.user.id, false), /用户不存在/);
});

test('租户管理员可以转授，但不能移除或停用最后一名活跃管理员，且支持编辑与强制下线', async () => {
  const shell = demoShell();
  const admin = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const member = await shell.identity.exchangeLaunchTicket('bob', 'nonce-bob');

  await assert.rejects(() => shell.access.setUserStatus(admin.user, admin.user.id, 'DISABLED'), /最后一名活跃管理员/);
  await assert.rejects(() => shell.access.setTenantAdmin(admin.user, admin.user.id, false), /最后一名活跃管理员/);

  const edited = await shell.access.updateUser(admin.user, member.user.id, { displayName: '鲍勃' });
  assert.equal(edited.displayName, '鲍勃');

  await shell.access.forceLogoutUser(admin.user, member.user.id);
  assert.ok((await shell.store.repo.findSessionById(member.session.id))?.revokedAt);

  const detail = await shell.access.userDetail(admin.user, member.user.id);
  assert.ok(detail.permissions.includes('demo:view'));

  const promoted = await shell.access.setTenantAdmin(admin.user, member.user.id, true);
  assert.equal(promoted.tenantAdmin, true);

  await shell.access.setUserStatus(admin.user, member.user.id, 'DISABLED');
  await assert.rejects(() => shell.access.setTenantAdmin(admin.user, admin.user.id, false), /最后一名活跃管理员/);

  await shell.access.setUserStatus(admin.user, member.user.id, 'ACTIVE');
  const demoted = await shell.access.setTenantAdmin(admin.user, member.user.id, false);
  assert.equal(demoted.tenantAdmin, false);
});

test('角色 CRUD 与权限树更新：删除自定义角色时自动清理用户挂载并记录审计日志', async () => {
  const shell = demoShell();
  const admin = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const member = await shell.identity.exchangeLaunchTicket('bob', 'nonce-bob');

  const created = await shell.access.createRole(admin.user, {
    code: 'exporter',
    name: '报表导出专员',
    description: '仅可查看和导出报表',
    permissionCodes: ['demo:view', 'demo:report', 'demo:export'],
  });
  assert.equal(created.code, 'exporter');

  await shell.access.setUserRoles(admin.user, member.user.id, ['exporter']);
  const bobAfterAssign = (await shell.store.repo.findUserById(member.user.id))!;
  assert.deepEqual(bobAfterAssign.roleCodes, ['exporter']);
  assert.ok((await shell.access.permissionsOf(bobAfterAssign)).includes('demo:export'));

  const updated = await shell.access.updateRole(admin.user, 'exporter', {
    name: '只读报表员',
    permissionCodes: ['demo:view', 'demo:report'],
  });
  assert.equal(updated.name, '只读报表员');
  assert.equal((await shell.access.permissionsOf(bobAfterAssign)).includes('demo:export'), false);

  await assert.rejects(() => shell.access.deleteRole(admin.user, 'member'), /内置角色不允许删除/);
  await shell.access.deleteRole(admin.user, 'exporter');

  const bobAfterDelete = (await shell.store.repo.findUserById(member.user.id))!;
  assert.deepEqual(bobAfterDelete.roleCodes, ['member']);

  const auditPage = await shell.access.auditsIn('tenant-a', { keyword: 'exporter', pageNum: 1, pageSize: 10 });
  assert.ok(auditPage.total >= 3);
});

test('菜单管理：支持按租户新增、排序、隐藏、保护核心菜单与恢复默认', async () => {
  const shell = demoShell();
  const adminA = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const adminB = await shell.identity.exchangeLaunchTicket('tenant-b-cindy', 'nonce-tenant-b-cindy');

  const custom = await shell.menu.create(adminA.user, {
    key: 'analytics',
    label: '数据分析',
    permission: 'demo:report',
    parentKey: 'business',
    icon: 'reports',
    sort: 5,
  });
  assert.equal(custom.key, 'analytics');

  await shell.menu.update(adminA.user, 'reports', { visible: false });
  await assert.rejects(() => shell.menu.update(adminA.user, 'system:menus', { visible: false }), /不允许隐藏/);
  await assert.rejects(() => shell.menu.remove(adminA.user, 'home'), /内置菜单不可删除/);

  const visibleA = (await shell.menu.visibleForUser(adminA.user)).map((m) => m.key);
  const visibleB = (await shell.menu.visibleForUser(adminB.user)).map((m) => m.key);
  assert.ok(visibleA.includes('analytics'));
  assert.equal(visibleA.includes('reports'), false);
  // 租户 B 完全不受租户 A 菜单定制影响
  assert.equal(visibleB.includes('analytics'), false);
  assert.ok(visibleB.includes('reports'));

  await shell.menu.remove(adminA.user, 'analytics');
  await shell.menu.reset(adminA.user);
  assert.ok((await shell.menu.visibleForUser(adminA.user)).some((m) => m.key === 'reports'));
});

test('系统配置：支持修改品牌名称、图标、水印、公告与默认主题，按租户隔离并拦截非法 URL', async () => {
  const shell = demoShell();
  const adminA = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  await shell.identity.exchangeLaunchTicket('tenant-b-cindy', 'nonce-tenant-b-cindy');

  const updated = await shell.settings.update(adminA.user, {
    systemName: '元引数据工作台',
    logoType: 'preset',
    logoValue: 'cube',
    watermarkEnabled: true,
    announcement: '系统维护通知',
    defaultPrimaryColor: '#059669',
    defaultNavMode: 'side',
  });
  assert.equal(updated.systemName, '元引数据工作台');
  assert.equal(updated.watermarkEnabled, true);

  // 租户 B 仍保持默认配置
  const settingsB = await shell.settings.getForTenant('tenant-b');
  assert.equal(settingsB.systemName, '示例应用');
  assert.equal(settingsB.watermarkEnabled, false);

  // 拒绝不安全的 javascript: 协议图标地址
  await assert.rejects(
    () => shell.settings.update(adminA.user, { logoType: 'url', logoValue: 'javascript:alert(1)' }),
    /图标地址仅支持/,
  );

  const reset = await shell.settings.reset(adminA.user);
  assert.equal(reset.systemName, '示例应用');
});

test('数据字典按租户隔离：类型与字典项 CRUD、禁用态过滤与级联删除', async () => {
  const shell = demoShell();
  const adminA = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const adminB = await shell.identity.exchangeLaunchTicket('tenant-b-cindy', 'nonce-tenant-b-cindy');

  await shell.dict.createType(adminA.user, { code: 'priority', name: '优先级' });
  const itemHigh = await shell.dict.createItem(adminA.user, {
    dictCode: 'priority',
    label: '高',
    value: 'high',
    sort: 1,
    tagColor: 'red',
  });
  await shell.dict.createItem(adminA.user, {
    dictCode: 'priority',
    label: '低',
    value: 'low',
    sort: 2,
    status: 'DISABLED',
  });

  const activeA = await shell.dict.listItems('tenant-a', 'priority', true);
  assert.deepEqual(
    activeA.map((i) => i.value),
    ['high'],
  );
  assert.deepEqual(await shell.dict.listTypes('tenant-b'), []);

  await assert.rejects(() => shell.dict.updateItem(adminB.user, itemHigh.id, { label: '越权' }), /字典项不存在/);

  await shell.dict.deleteType(adminA.user, 'priority');
  assert.deepEqual(await shell.dict.listItems('tenant-a', 'priority', false), []);
});

test('窗口委托在后端兑换一次性凭据并经 Runtime 返回业务结果，重复登出通知不误删新会话', async () => {
  const shell = demoShell();
  const first = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  const result = await shell.callRuntime<{ rows: Array<{ name: string }> }>(first.session.id, {
    targetApplication: 'data-governance',
    method: 'GET',
    path: '/integration/metaos/datasources',
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.rows[0]?.name, 'alice 的订单库');

  await shell.identity.backChannelLogout('sid-alice:jti-1');
  assert.ok((await shell.store.repo.findSessionById(first.session.id))?.revokedAt);
  const reopened = await shell.identity.exchangeLaunchTicket('alice', 'nonce-alice');
  await shell.identity.backChannelLogout('sid-alice:jti-1');
  assert.equal((await shell.store.repo.findSessionById(reopened.session.id))?.revokedAt, null);
});

test('没有入口角色不能进入应用（真实命中 AccessService entry_denied）', async () => {
  const shell = demoShell();
  await assert.rejects(
    shell.identity.exchangeLaunchTicket('no-entry-guest', 'nonce-no-entry-guest'),
    (error: { status?: number; code?: string }) => error.status === 403 && error.code === 'entry_denied',
  );
  await assert.rejects(
    shell.identity.exchangeLaunchTicket('', 'nonce-'),
    (error: { status?: number; code?: string }) => error.status === 400 && error.code === 'invalid_ticket',
  );
});

test('Drizzle PostgreSQL Schema 完整导出全部 10 张壳表', () => {
  assert.deepEqual(Object.keys(shellSchema).sort(), [
    'shellAudits',
    'shellDictItems',
    'shellDictTypes',
    'shellEphemeralStates',
    'shellJtiRecords',
    'shellRoles',
    'shellSessions',
    'shellTenantMenus',
    'shellTenantSettings',
    'shellUsers',
  ]);
});
