// @ts-nocheck
import * as XLSX from 'xlsx';
export function buildExport(kind, result, base, incoming) {
  if (kind === 'merged') {
    if (!base) {
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(result.output), '正常记录');
      return workbook;
    }
    const workbook = XLSX.read(base.data, { type: 'array', cellStyles: true });
    const s = base.sheets[base.selected], ws = workbook.Sheets[s.name];
    // 仅写入变更单元格，保留未修改的公式和其他工作表。
    for (let row = 0; row < result.output.length; row++) for (let col = 0; col < result.output[row].length; col++) {
      const value = result.output[row][col] ?? '';
      if (value !== (s.rows[row]?.[col] ?? '')) {
        const addr = XLSX.utils.encode_cell({ r: row, c: col }), old = ws[addr];
        ws[addr] = { t: typeof value === 'number' ? 'n' : typeof value === 'boolean' ? 'b' : 's', v: value, ...(old?.s ? { s: old.s } : {}) };
      }
    }
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    range.e.r = Math.max(range.e.r, result.output.length - 1); range.e.c = Math.max(range.e.c, result.headers.length - 1);
    ws['!ref'] = XLSX.utils.encode_range(range);
    return workbook;
  }
  const s = incoming.sheets[incoming.selected];
  const rows = kind === 'problems'
    ? [['问题原因', '来源文件', '工作表', '原始行号', ...s.rows[s.header]], ...result.problems.map(p => [p.reason, incoming.name, s.name, p.row, ...p.values])]
    : [['处理方式', '身份证号', '新增表行号', '合并表行号', '变更字段', '原值', '新值'], ...result.changes.flatMap(c => c.details.length ? c.details.map(d => [c.action, c.id, c.row, c.targetRow, d.field, d.before, d.after]) : [[c.action, c.id, c.row, c.targetRow, '', '', '']])];
  const workbook = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = rows[0].map((_, i) => ({ wch: i === 0 ? 45 : 24 }));
  XLSX.utils.book_append_sheet(workbook, ws, kind === 'problems' ? '问题表' : '变更明细');
  return workbook;
}

