/** ノリ打ちの1人分 */
export interface Member {
  name: string;
  invest: number;
  payout: number;
}

export interface Transfer {
  from: string;
  to: string;
  amount: number;
}

export interface Settlement {
  invest: number;
  payout: number;
  profit: number;
  /** 1人あたりの収支（1円未満は切り捨て） */
  share: number;
  /** 切り捨てで余った円 */
  rest: number;
  transfers: Transfer[];
}

/**
 * ノリ打ちの精算。全員の収支を合計して人数で割り、
 * 手元のお金（回収−投資）が1人分より多い人から少ない人へ渡す額を出す。
 */
export function settle(members: Member[]): Settlement {
  const n = members.length;
  const invest = members.reduce((s, m) => s + m.invest, 0);
  const payout = members.reduce((s, m) => s + m.payout, 0);
  const profit = payout - invest;
  if (n === 0) return { invest, payout, profit, share: 0, rest: 0, transfers: [] };
  const share = Math.floor(profit / n);
  const rest = profit - share * n;

  // 多く持っている人（+）と足りない人（−）
  const bal = members.map((m, i) => ({ i, name: m.name, d: m.payout - m.invest - share }));
  // 余りは先頭の人（ふつうは自分）が持つ
  bal[0].d -= rest;
  const give = bal.filter((b) => b.d > 0).sort((a, b) => b.d - a.d);
  const get = bal.filter((b) => b.d < 0).sort((a, b) => a.d - b.d);
  const transfers: Transfer[] = [];
  let gi = 0;
  let ti = 0;
  while (gi < give.length && ti < get.length) {
    const amount = Math.min(give[gi].d, -get[ti].d);
    if (amount > 0) transfers.push({ from: give[gi].name, to: get[ti].name, amount });
    give[gi].d -= amount;
    get[ti].d += amount;
    if (give[gi].d === 0) gi++;
    if (get[ti].d === 0) ti++;
  }
  return { invest, payout, profit, share, rest, transfers };
}
