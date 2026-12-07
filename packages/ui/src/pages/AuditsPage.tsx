import { Button, Card, Input, message, Space, Table, Tag, Typography } from 'antd';
import { Paragraph, Text } from '../Typography.tsx';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createShellApi, type ShellAuditRecord } from '../api.ts';
import { useShellSession } from '../context.tsx';

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false });
}

function actionColor(action: string): string {
  if (action.includes('delete') || action.includes('revoke') || action.includes('DISABLED')) return 'error';
  if (action.includes('create') || action.includes('grant') || action.includes('bootstrap')) return 'success';
  return 'processing';
}

/** 壳内置系统管理页：租户操作审计日志（关键词检索 + 服务端分页）。 */
export function AuditsPage({ basePath: propBasePath }: { basePath?: string }) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [msgApi, contextHolder] = message.useMessage();

  const [records, setRecords] = useState<ShellAuditRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (nextPage = pageNum, nextSize = pageSize) => {
      if (!basePath) return;
      setLoading(true);
      try {
        const page = await api.listAudits({
          keyword: keyword.trim() || undefined,
          pageNum: nextPage,
          pageSize: nextSize,
        });
        setRecords(page.items);
        setTotal(page.total);
      } catch (error) {
        msgApi.error((error as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [api, basePath, keyword, msgApi, pageNum, pageSize],
  );

  useEffect(() => {
    void load(pageNum, pageSize);
  }, [load, pageNum, pageSize]);

  return (
    <>
      {contextHolder}
      <Card
        className="mg-card"
        title={`操作记录（共 ${total} 条）`}
        extra={
          <Space wrap size={8}>
            <Input.Search
              allowClear
              placeholder="搜索动作 / 目标 / 操作人"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onSearch={() => {
                setPageNum(1);
                void load(1, pageSize);
              }}
              style={{ width: 250 }}
            />
            <Button onClick={() => void load(pageNum, pageSize)}>刷新</Button>
          </Space>
        }
      >
        <Table
          rowKey="id"
          size="middle"
          loading={loading}
          scroll={{ x: 'max-content' }}
          dataSource={records}
          pagination={{
            current: pageNum,
            pageSize,
            total,
            showTotal: (count) => `共 ${count} 条记录`,
            onChange: (p, s) => {
              setPageNum(p);
              setPageSize(s);
            },
          }}
          columns={[
            {
              title: '时间',
              dataIndex: 'at',
              width: 186,
              render: (at: number) => (
                <Text style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5 }}>
                  {formatTime(at)}
                </Text>
              ),
            },
            {
              title: '操作人',
              dataIndex: 'operatorName',
              width: 130,
              render: (name: string) => <Text strong>{name}</Text>,
            },
            {
              title: '动作',
              dataIndex: 'action',
              width: 195,
              render: (action: string) => <Tag color={actionColor(action)}>{action}</Tag>,
            },
            {
              title: '目标对象',
              dataIndex: 'target',
              width: 190,
              render: (target: string) => <span className="mg-code">{target}</span>,
            },
            { title: '详情', dataIndex: 'detail' },
          ]}
        />
      </Card>
    </>
  );
}
