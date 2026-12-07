// @ts-nocheck
import * as XLSX from 'xlsx';

const provinces = new Set('11 12 13 14 15 21 22 23 31 32 33 34 35 36 37 41 42 43 44 45 46 50 51 52 53 54 61 62 63 64 65 71 81 82'.split(' '));
const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
export function normalize(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s/g, '').toUpperCase();
}
export function validate(value, numeric = false, now = new Date()) {
  const id = normalize(value);
  if (!id) return { id, ok: false, reason: '身份证号为空' };
  if (numeric && id.length >= 16) return { id, ok: false, reason: '以数字存储，可能已丢失精度；请从原始资料重新录入文本号码' };
  if (/^\d{15}$/.test(id)) return { id, ok: false, reason: '15位旧版号码，需核对并补充18位身份证号' };
  if (!/^\d{17}[\dX]$/.test(id)) return { id, ok: false, reason: '格式错误：应为18位，末位可为X' };
  if (!provinces.has(id.slice(0, 2)) || id.slice(2, 6) === '0000') return { id, ok: false, reason: '行政区划码格式异常' };
  const y = +id.slice(6, 10), m = +id.slice(10, 12), d = +id.slice(12, 14);
  const date = new Date(y, m - 1, d);
  if (y < 1800 || date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d || date > now) return { id, ok: false, reason: '出生日期无效或晚于当前日期' };
  if (id.slice(14, 17) === '000') return { id, ok: false, reason: '顺序码不能为000' };
  const check = '10X98765432'[weights.reduce((sum, w, i) => sum + +id[i] * w, 0) % 11];
  if (check !== id[17]) return { id, ok: false, reason: '身份证校验码不匹配' };
  return { id, ok: true, reason: '格式、出生日期、校验码通过' };
}
const isHeader = value => /身份证|公民身份|证件号码|证件号/.test(normalize(value));
export function parseWorkbook(bytes, filename) {
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: false, raw: true });
  if (!workbook.SheetNames.length) throw new Error('未读取到工作表');
  return workbook.SheetNames.map(name => {
    const ws = workbook.Sheets[name];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: true, range: 0 });
    const header = rows.findIndex((row, i) => i < 50 && row.some(isHeader));
    const h = header < 0 ? 0 : header;
    return { filename, name, rows, header: h, column: header < 0 ? -1 : rows[h].findIndex(isHeader), enabled: header >= 0 };
  });
}
export function checkSheets(sheets) {
  const records = [];
  for (const sheet of sheets.filter(s => s.enabled && s.column >= 0)) {
    const headers = sheet.rows[sheet.header] || [];
    const nameCol = headers.findIndex(v => /^(姓名|人员姓名|执法人员姓名)$/.test(normalize(v)));
    for (let i = sheet.header + 1; i < sheet.rows.length; i++) {
      const row = sheet.rows[i];
      if (!row.some(v => String(v ?? '').trim())) continue;
      if (isHeader(row[sheet.column])) continue;
      const value = row[sheet.column];
      records.push({ filename: sheet.filename, sheet: sheet.name, row: i + 1, name: nameCol < 0 ? '' : String(row[nameCol] ?? ''), raw: String(value ?? ''), ...validate(value, typeof value === 'number') });
    }
  }
  const groups = new Map();
  for (const record of records) if (record.id) {
    if (!groups.has(record.id)) groups.set(record.id, []);
    groups.get(record.id).push(record);
  }
  for (const record of records) {
    const peers = groups.get(record.id) || [];
    record.count = peers.length;
    record.duplicate = peers.length > 1;
    record.locations = record.duplicate ? peers.map(p => `${p.filename} / ${p.sheet} / 第${p.row}行`).join('；') : '';
  }
  return records;
}

