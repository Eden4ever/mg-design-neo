// @ts-nocheck
import { normalize, validate } from './checker.ts';
import { canonicalField, missingFields, resolveLayout, resolvedValues, screenValues } from './screening.ts';
const text = v => String(v ?? '').trim();
export function mergeTables(base, incoming, overwriteEmpty = false) {
  if (!incoming) throw new Error('请上传新增表');
  // 先把同义列（执法证件号 / 执法证号、执法主体 / 组织机构等）收敛成一列，避免合并出半空的重复列。
  const sourceHeaders = incoming.rows[incoming.header].map(text);
  const layout = resolveLayout(sourceHeaders, incoming.column);
  const kept = sourceHeaders.map((_, index) => index).filter(index => !layout.skipped.has(index));
  const conflicts = new Map();
  const rows = incoming.rows.map((row, index) => {
    const resolved = resolvedValues(row, layout);
    if (resolved.conflicts.length) conflicts.set(index, resolved.conflicts);
    return kept.map(column => resolved.values[column]);
  });
  const source = { header: incoming.header, column: kept.indexOf(incoming.column), rows };
  const nh = kept.map(index => sourceHeaders[index]);
  base ??= { rows: [[...nh]], header: 0, column: source.column };
  const bh = base.rows[base.header].map(text);
  for (const [name, headers] of [['原表', bh], ['新增表', nh]]) {
    const nonempty = headers.filter(Boolean);
    if (new Set(nonempty).size !== nonempty.length) throw new Error(`${name}存在重名字段，请先修改表头，避免更新错列。`);
  }
  if (base.column < 0 || source.column < 0) throw new Error('请选择两张表的身份证列');
  for (let row = source.header + 1; row < source.rows.length; row++) {
    source.rows[row].forEach((value, col) => {
      if (text(value) && !nh[col] && col !== source.column) throw new Error(`新增表第${col + 1}列有数据但没有字段名，请补充表头后重试。`);
    });
  }
  const headers = [...bh];
  const known = new Map();
  bh.forEach((header, index) => { const canonical = canonicalField(header); if (canonical && !known.has(canonical)) known.set(canonical, index); });
  const mapping = nh.map((header, index) => {
    if (index === source.column) return base.column;
    if (!header) return -1;
    const canonical = canonicalField(header);
    if (canonical && known.has(canonical)) return known.get(canonical);
    const exact = headers.indexOf(header);
    if (exact >= 0) return exact;
    if (canonical) {
      const existing = headers.findIndex(value => canonicalField(value) === canonical);
      if (existing >= 0) return existing;
    }
    headers.push(header);
    if (canonical) known.set(canonical, headers.length - 1);
    return headers.length - 1;
  });
  const output = base.rows.map(r => [...r]);
  output[base.header] = headers;
  const index = new Map(), counts = new Map(), problems = [], changes = [];
  for (let i = base.header + 1; i < output.length; i++) {
    const id = normalize(output[i][base.column]);
    if (!id) continue;
    if (!index.has(id)) index.set(id, []);
    index.get(id).push(i);
  }
  const data = source.rows.map((values, i) => ({ values, row: i + 1 })).filter(r => r.row > source.header + 1 && r.values.some(v => text(v)));
  for (const r of data) { const id = normalize(r.values[source.column]); if (id) counts.set(id, (counts.get(id) || 0) + 1); }
  const screening = resolveLayout(nh, source.column);
  let added = 0, updated = 0, unchanged = 0;
  for (const record of data) {
    const raw = record.values[source.column], check = validate(raw, typeof raw === 'number'), reasons = [];
    const targets = index.get(check.id) || [];
    if (!check.ok) reasons.push(check.reason);
    if (check.id && counts.get(check.id) > 1) reasons.push('新增表内身份证重复，需人工确认保留记录');
    // 新增记录必须带齐关键字段；更新已有记录时留空表示不修改，只检查已填值的格式。
    reasons.push(...screenValues(record.values, screening, { require: targets.length === 0 }), ...(conflicts.get(record.row - 1) || []));
    if (targets.length > 1) reasons.push('原表内身份证重复，无法确定更新哪一行');
    if (reasons.length) { problems.push({ ...record, id: check.id, reason: reasons.join('；') }); continue; }
    if (targets.length === 1) {
      const target = output[targets[0]], details = [];
      nh.forEach((_, i) => {
        const v = record.values[i] ?? '', col = mapping[i];
        if (col < 0 || i === source.column || (!overwriteEmpty && text(v) === '')) return;
        if (String(target[col] ?? '') !== String(v)) { details.push({ column: col, field: headers[col], before: target[col] ?? '', after: v }); target[col] = v; }
      });
      if (details.length) { updated++; changes.push({ id: check.id, row: record.row, targetRow: targets[0] + 1, action: '更新', details }); }
      else { unchanged++; changes.push({ id: check.id, row: record.row, targetRow: targets[0] + 1, action: '无变化', details: [] }); }
    } else {
      const row = Array(headers.length).fill('');
      record.values.forEach((v, i) => { if (mapping[i] >= 0) row[mapping[i]] = i === source.column ? check.id : v; });
      output.push(row); added++;
      changes.push({ id: check.id, row: record.row, targetRow: output.length, action: '追加', details: [] });
    }
  }
  return { output, headers, problems, changes, added, updated, unchanged, total: data.length, missingFields: missingFields(nh, source.column) };
}

