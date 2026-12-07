import type { DashboardReport } from './shared/report.ts';

export const API_BASE = import.meta.env.VITE_API_BASE || '/smrq';

async function payload(response: Response): Promise<{ report?: DashboardReport | null; message?: string }> {
  return response.json().catch(() => ({})) as Promise<{ report?: DashboardReport | null; message?: string }>;
}

export async function fetchCurrentReport(): Promise<DashboardReport | null> {
  const response = await fetch(`${API_BASE}/api/report/current`, { credentials: 'include', cache: 'no-store' });
  const result = await payload(response);
  if (!response.ok) throw new Error(result.message || '聚合报表加载失败');
  return result.report ?? null;
}

export async function exportCurrentReport(): Promise<void> {
  const response = await fetch(`${API_BASE}/api/report/export`, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) {
    const result = await payload(response);
    throw new Error(result.message || '聚合报表导出失败');
  }
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const filename = match ? decodeURIComponent(match[1]) : '扫码入企聚合报表.xlsx';
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
