const nf = new Intl.NumberFormat('ja-JP');

/** 1234 -> "1,234" */
export const num = (n: number) => nf.format(n);

/** 符号つき金額。マイナスは全角風の「−」 */
export const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '±') + nf.format(Math.abs(n));

export const yen = (n: number) => `${signed(n)}円`;

export const tone = (n: number) => (n > 0 ? 'plus' : n < 0 ? 'minus' : 'zero');

const WD = ['日', '月', '火', '水', '木', '金', '土'];

export function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

/** "2026-12-14" -> "12/14 (月)" */
export function shortDate(s: string) {
  const [y, m, d] = s.split('-').map(Number);
  const wd = WD[new Date(y, m - 1, d).getDay()];
  return `${m}/${String(d).padStart(2, '0')} (${wd})`;
}

/** 数字以外を落として整数に。空なら null */
export function parseIntLoose(s: string | undefined | null): number | null {
  if (s == null) return null;
  const t = String(s).replace(/[,\s円]/g, '').replace(/[−ー－]/g, '-');
  if (t === '' || t === '-') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** カレンダー用の短い金額。12400 -> "+1.2万"、-6000 -> "−6千" */
export function shortYen(n: number) {
  if (n === 0) return '±0';
  const s = n > 0 ? '+' : '−';
  const a = Math.abs(n);
  if (a >= 10000) return `${s}${(a / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  return `${s}${Math.max(1, Math.round(a / 1000))}千`;
}

/** "2026-12" を月単位でずらす */
export function addMonth(ym: string, d: number) {
  const [y, m] = ym.split('-').map(Number);
  const t = new Date(y, m - 1 + d, 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`;
}
