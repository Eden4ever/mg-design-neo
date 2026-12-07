// @ts-nocheck
// 字段归一与行级初筛规则。下游导入系统只认一套字段名，所以语义相同的列必须先合并成一列。
const ALIASES = {
  姓名: ['姓名', '人员姓名', '执法人员姓名'],
  身份证号: ['身份证号', '身份证号码', '公民身份号码', '公民身份证号', '身份证件号码'],
  执法证件号: ['执法证件号', '执法证号', '执法证件编号', '执法证编号', '执法证件号码'],
  执法主体: ['执法主体', '组织机构', '执法单位', '所属单位', '单位名称'],
};
export const REQUIRED_FIELDS = ['姓名', '执法证件号', '执法主体'];
const key = value => String(value ?? '').normalize('NFKC').replace(/\s/g, '').toUpperCase();

export function canonicalField(header) {
  const value = key(header);
  if (!value) return '';
  for (const [canonical, aliases] of Object.entries(ALIASES)) {
    if (aliases.some(alias => key(alias) === value)) return canonical;
  }
  return '';
}

export function fieldGroups(headers) {
  const groups = new Map();
  headers.forEach((header, index) => {
    const canonical = canonicalField(header);
    if (!canonical) return;
    if (!groups.has(canonical)) groups.set(canonical, []);
    groups.get(canonical).push(index);
  });
  return groups;
}

// 同一字段出现多列时只保留一列：身份证列优先，其余取最左侧一列，多出来的列标记为跳过。
// 表头完全同名（如两张表都有“姓名”）不在这里合并，交由重名校验报错，避免静默改写错列。
export function resolveLayout(headers, idColumn = -1) {
  const groups = fieldGroups(headers);
  const primary = new Map(), skipped = new Set();
  for (const [canonical, indexes] of groups) {
    const keep = indexes.includes(idColumn) ? idColumn : indexes[0];
    primary.set(canonical, keep);
    indexes.filter(index => index !== keep && key(headers[index]) !== key(headers[keep])).forEach(index => skipped.add(index));
  }
  return { groups, primary, skipped };
}

// 把同义多列的值按行合并到主列，取值优先非空；两列都有值且不一致时记为冲突。
export function resolvedValues(values, layout) {
  const output = [...values], conflicts = [];
  for (const [canonical, indexes] of layout.groups) {
    const filled = indexes.filter(index => String(values[index] ?? '').trim());
    const distinct = [...new Set(filled.map(index => String(values[index]).trim()))];
    if (distinct.length > 1) conflicts.push(`“${canonical}”的同义列取值不一致（${distinct.join(' / ')}）`);
    output[layout.primary.get(canonical)] = filled.length ? values[filled[0]] : '';
  }
  return { values: output, conflicts };
}

// 各执法主体的编号规则并不统一（公安 6 位数字、税务“豫税征…”、气象 11 位数字），
// 因此这里只拦截“少于 6 位纯数字”这一种明确的数据损坏（Excel 丢前导零），不按位数上限设卡。
export function certificateProblem(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/\s/.test(text)) return '“执法证件号”含空格，请清理后重试';
  if (/^\d+$/.test(text) && text.length < 6) return `“执法证件号”为 ${text.length} 位纯数字，疑似丢失前导零，请核对原始资料`;
  if (text.length > 40) return '“执法证件号”长度异常，请核对';
  return '';
}

// require=false 时只做格式检查：更新已有记录允许留空表示“不修改该字段”。
export function screenValues(values, layout, { require = true } = {}) {
  const reasons = [], certificate = layout.primary.get('执法证件号');
  for (const field of REQUIRED_FIELDS) {
    const index = layout.primary.get(field);
    if (index === undefined) continue;
    const value = String(values[index] ?? '').trim();
    if (!value) { if (require) reasons.push(`“${field}”不能为空`); continue; }
    if (index === certificate) {
      const problem = certificateProblem(value);
      if (problem) reasons.push(problem);
    }
  }
  return reasons;
}

export function missingFields(headers, idColumn) {
  const { primary } = resolveLayout(headers, idColumn);
  return REQUIRED_FIELDS.filter(field => !primary.has(field));
}

