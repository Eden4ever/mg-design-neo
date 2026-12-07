import { Tag } from 'antd';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createShellApi, type ShellDictItem } from './api.ts';
import type { ShellSession } from './session.ts';

export interface ShellContextValue {
  basePath: string;
  session: ShellSession | null;
  refreshSession: (recheck?: boolean) => Promise<void>;
}

export const ShellContext = createContext<ShellContextValue>({
  basePath: '',
  session: null,
  refreshSession: async () => {},
});

/** 获取当前壳会话、basePath 与刷新方法。 */
export function useShellSession(): ShellContextValue {
  return useContext(ShellContext);
}

/** 按钮/模块级权限判断 Hook。 */
export function usePermission() {
  const { session } = useShellSession();
  const permissions = session?.permissions ?? [];
  const isTenantAdmin = Boolean(session?.user?.tenantAdmin);

  return useMemo(
    () => ({
      permissions,
      isTenantAdmin,
      hasPermission(code: string | string[]): boolean {
        if (isTenantAdmin) return true;
        if (Array.isArray(code)) return code.some((item) => permissions.includes(item));
        return permissions.includes(code);
      },
    }),
    [isTenantAdmin, permissions],
  );
}

/** 若依风格按钮级权限守卫组件：无权限时隐藏或渲染 fallback。 */
export function Perm({
  code,
  fallback = null,
  children,
}: {
  code: string | string[];
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { hasPermission } = usePermission();
  return <>{hasPermission(code) ? children : fallback}</>;
}

/** 读取当前租户启用态数据字典项的 Hook（按 basePath + tenantId + dictCode 自动更新）。 */
export function useDict(dictCode: string) {
  const { basePath, session } = useShellSession();
  const tenantId = session?.user?.tenantId || '';
  const [items, setItems] = useState<ShellDictItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!basePath || !tenantId || !dictCode) {
      setItems([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    createShellApi(basePath)
      .listActiveDictItems(dictCode)
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [basePath, tenantId, dictCode]);

  const byValue = useMemo(() => {
    const map = new Map<string, ShellDictItem>();
    for (const item of items) map.set(item.value, item);
    return map;
  }, [items]);

  return {
    items,
    loading,
    byValue,
    getLabel(value: string): string {
      return byValue.get(value)?.label ?? value;
    },
    getColor(value: string): string {
      return byValue.get(value)?.tagColor || 'default';
    },
  };
}

/** 业务表格直接使用的字典标签组件。 */
export function DictTag({ dictCode, value }: { dictCode: string; value: string }) {
  const { getLabel, getColor } = useDict(dictCode);
  return <Tag color={getColor(value)}>{getLabel(value)}</Tag>;
}
