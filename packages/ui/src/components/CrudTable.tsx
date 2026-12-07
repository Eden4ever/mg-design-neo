import { Button, Card, Input, Space, Table, type TableProps } from 'antd';
import type { ReactNode } from 'react';
import { Perm } from '../context.tsx';

export interface CrudTableProps<T extends object> extends Omit<TableProps<T>, 'title'> {
  title: ReactNode;
  searchPlaceholder?: string;
  keyword?: string;
  onKeywordChange?: (value: string) => void;
  onSearch?: (value: string) => void;
  onRefresh?: () => void;
  /** 新建按钮文字与回调；若配置 createPermission 则自动套用 <Perm /> 权限守卫。 */
  createText?: string;
  createPermission?: string | string[];
  onCreate?: () => void;
  /** 额外筛选控件（如 Select、MetaosOrgTreeSelect）。 */
  filters?: ReactNode;
  /** 右侧附加操作按钮。 */
  toolbarExtra?: ReactNode;
}

/** 若依风格通用业务 CRUD 列表容器（卡片 + 搜索筛选工具栏 + 权限守卫新建按钮 + 标准分页表）。 */
export function CrudTable<T extends object>({
  title,
  searchPlaceholder = '输入关键词搜索',
  keyword,
  onKeywordChange,
  onSearch,
  onRefresh,
  createText = '新建',
  createPermission,
  onCreate,
  filters,
  toolbarExtra,
  ...tableProps
}: CrudTableProps<T>) {
  const createButton = onCreate ? (
    <Button type="primary" onClick={onCreate}>
      {createText}
    </Button>
  ) : null;

  return (
    <Card
      className="mg-card"
      title={title}
      extra={
        <Space wrap>
          {onSearch || onKeywordChange ? (
            <Input.Search
              allowClear
              placeholder={searchPlaceholder}
              value={keyword}
              onChange={(e) => onKeywordChange?.(e.target.value)}
              onSearch={(val) => onSearch?.(val)}
              style={{ width: '100%', maxWidth: 220 }}
            />
          ) : null}
          {filters}
          {toolbarExtra}
          {onRefresh ? <Button onClick={onRefresh}>刷新</Button> : null}
          {createButton
            ? createPermission
              ? <Perm code={createPermission}>{createButton}</Perm>
              : createButton
            : null}
        </Space>
      }
    >
      <Table<T> scroll={{ x: 'max-content' }} {...tableProps} />
    </Card>
  );
}
