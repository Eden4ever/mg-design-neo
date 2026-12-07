import { Select, TreeSelect, type SelectProps, type TreeSelectProps } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createShellApi, type ShellDirectoryOrg, type ShellDirectoryUser } from '../api.ts';
import { useShellSession } from '../context.tsx';

export interface MetaosUserSelectProps extends Omit<SelectProps<string | string[]>, 'options' | 'onSearch'> {
  basePath?: string;
}

/** 对接壳目录代理（GET /shell/directory/users）的可搜索选人组件，窗口与独立 OIDC 模式自动适配。 */
export function MetaosUserSelect({ basePath: propBasePath, placeholder = '搜索并选择成员', ...rest }: MetaosUserSelectProps) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [users, setUsers] = useState<ShellDirectoryUser[]>([]);
  const [loading, setLoading] = useState(false);

  const search = useCallback(
    async (keyword = '') => {
      if (!basePath) return;
      setLoading(true);
      try {
        const page = await api.searchDirectoryUsers(keyword);
        setUsers(page.items || []);
      } catch {
        setUsers([]);
      } finally {
        setLoading(false);
      }
    },
    [api, basePath],
  );

  useEffect(() => {
    void search('');
  }, [search]);

  return (
    <Select
      showSearch
      allowClear
      filterOption={false}
      loading={loading}
      placeholder={placeholder}
      onSearch={(kw) => void search(kw)}
      options={users.map((u) => ({
        value: u.id,
        label: `${u.name || u.username} (@${u.username})`,
        disabled: u.enabled === false,
      }))}
      {...rest}
    />
  );
}

interface OrgTreeNode {
  value: string;
  title: string;
  children?: OrgTreeNode[];
}

function buildOrgTree(items: ShellDirectoryOrg[]): OrgTreeNode[] {
  const nodeMap = new Map<string, OrgTreeNode>();
  for (const item of items) {
    nodeMap.set(item.id, {
      value: item.id,
      title: item.display_name || item.name || item.code || item.id,
    });
  }
  const roots: OrgTreeNode[] = [];
  for (const item of items) {
    const node = nodeMap.get(item.id)!;
    if (item.parent_id && nodeMap.has(item.parent_id)) {
      const parent = nodeMap.get(item.parent_id)!;
      parent.children = parent.children ? [...parent.children, node] : [node];
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export interface MetaosOrgTreeSelectProps extends Omit<TreeSelectProps<string | string[]>, 'treeData'> {
  basePath?: string;
}

/** 对接壳目录代理（GET /shell/directory/organizations）的组织树选择器，自动按 id/parent_id 组装层级。 */
export function MetaosOrgTreeSelect({
  basePath: propBasePath,
  placeholder = '选择所属组织',
  ...rest
}: MetaosOrgTreeSelectProps) {
  const ctx = useShellSession();
  const basePath = propBasePath ?? ctx.basePath;
  const api = useMemo(() => createShellApi(basePath), [basePath]);
  const [orgs, setOrgs] = useState<ShellDirectoryOrg[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!basePath) return;
    let cancelled = false;
    setLoading(true);
    api
      .listDirectoryOrgs()
      .then((page) => {
        if (!cancelled) setOrgs(page.items || []);
      })
      .catch(() => {
        if (!cancelled) setOrgs([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, basePath]);

  const treeData = useMemo(() => buildOrgTree(orgs), [orgs]);

  return (
    <TreeSelect
      allowClear
      showSearch
      treeDefaultExpandAll
      loading={loading}
      placeholder={placeholder}
      treeNodeFilterProp="title"
      treeData={treeData}
      {...rest}
    />
  );
}
