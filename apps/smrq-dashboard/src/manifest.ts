import type { AppManifest } from '@mg-design/server';

export const smrqManifest: AppManifest = {
  appId: 'smrq-dashboard',
  title: '扫码入企运行分析',
  basePath: '/smrq',
  entryRole: 'member',
  permissions: [
    { code: 'smrq:view', name: '查看聚合报表', group: '扫码入企' },
    { code: 'smrq:analysis', name: '查看专题分析', group: '扫码入企' },
    { code: 'smrq:export', name: '导出聚合报表', group: '扫码入企' },
  ],
  defaultMemberPermissions: ['smrq:view', 'smrq:analysis'],
  menus: [
    { key: 'overview', label: '综合总览', permission: 'smrq:view' },
    { key: 'operation', label: '运行分析', permission: 'smrq:view' },
    { key: 'burden', label: '主体负担', permission: 'smrq:analysis' },
    { key: 'risk', label: '质量风险', permission: 'smrq:analysis' },
    { key: 'quality', label: '数据质量', permission: 'smrq:analysis' },
  ],
};
