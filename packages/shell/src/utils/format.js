/** 金额展示：优先用后端给的人民币字符串，否则按微元整数换算（1 元 = 1,000,000 微元）。 */
export function fmtYuan(micro, yuanStr) {
  if (yuanStr !== undefined && yuanStr !== null && yuanStr !== '') return `¥ ${yuanStr}`;
  const n = Number(micro || 0) / 1000000;
  return `¥ ${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`;
}

/** 千分位数字。 */
export function fmtNum(v) {
  return Number(v || 0).toLocaleString('zh-CN');
}

/** 单价：元 / 百万单位。 */
export function fmtPrice(v) {
  return `¥ ${Number(v || 0).toFixed(2)}`;
}
