import type { Machine, PlayRecord, Store } from './db';
import { profitOf } from './db';

export const UNCLASSIFIED = '未分類';

export interface Lookup {
  machines: Map<string, Machine>;
  stores: Map<string, Store>;
}

export function makeLookup(machines: Machine[], stores: Store[]): Lookup {
  return {
    machines: new Map(machines.map((m) => [m.id, m])),
    stores: new Map(stores.map((s) => [s.id, s])),
  };
}

export function machineName(r: PlayRecord, lk: Lookup) {
  return (r.machineId && lk.machines.get(r.machineId)?.name) || UNCLASSIFIED;
}
export function aimName(r: PlayRecord, lk: Lookup) {
  if (!r.machineId || !r.aimId) return UNCLASSIFIED;
  return lk.machines.get(r.machineId)?.aims.find((a) => a.id === r.aimId)?.name || UNCLASSIFIED;
}
export function storeName(r: PlayRecord, lk: Lookup) {
  return (r.storeId && lk.stores.get(r.storeId)?.name) || UNCLASSIFIED;
}

export interface Row {
  key: string;
  label: string;
  count: number;
  profit: number;
  wins: number;
  ev: number;
  /** 機種別のときの機種ID（タップで詳細へ） */
  machineId?: string | null;
}

export function groupBy(records: PlayRecord[], keyOf: (r: PlayRecord) => { key: string; label: string; machineId?: string | null }): Row[] {
  const map = new Map<string, Row>();
  for (const r of records) {
    const k = keyOf(r);
    let row = map.get(k.key);
    if (!row) {
      row = { key: k.key, label: k.label, count: 0, profit: 0, wins: 0, ev: 0, machineId: k.machineId };
      map.set(k.key, row);
    }
    const p = profitOf(r);
    row.count++;
    row.profit += p;
    if (p > 0) row.wins++;
    row.ev += r.ev ?? 0;
  }
  return [...map.values()].sort((a, b) => {
    // 未分類は最後
    if ((a.label === UNCLASSIFIED) !== (b.label === UNCLASSIFIED)) return a.label === UNCLASSIFIED ? 1 : -1;
    return b.count - a.count || b.profit - a.profit;
  });
}

export const byMachine = (rs: PlayRecord[], lk: Lookup) =>
  groupBy(rs, (r) => ({ key: r.machineId ?? '_', label: machineName(r, lk), machineId: r.machineId }));

/** 狙い目別は名前でまとめる（例: どの機種の「天井狙い」も一緒） */
export const byAim = (rs: PlayRecord[], lk: Lookup) =>
  groupBy(rs, (r) => {
    const n = aimName(r, lk);
    return { key: n, label: n };
  });

export const byMachineAim = (rs: PlayRecord[], lk: Lookup) =>
  groupBy(rs, (r) => {
    const m = machineName(r, lk);
    const a = aimName(r, lk);
    const label = m === UNCLASSIFIED ? UNCLASSIFIED : `${m} / ${a}`;
    return { key: `${r.machineId ?? '_'}|${r.aimId ?? '_'}`, label, machineId: r.machineId };
  });

export function sortChrono(rs: PlayRecord[]) {
  return [...rs].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
}

export function totals(rs: PlayRecord[]) {
  let profit = 0;
  let ev = 0;
  let evProfit = 0;
  let evCount = 0;
  for (const r of rs) {
    const p = profitOf(r);
    profit += p;
    if (r.ev != null) {
      ev += r.ev;
      evProfit += p;
      evCount++;
    }
  }
  return { count: rs.length, profit, ev, evProfit, evCount };
}

/** 期待値が入っている記録だけで、期待値の累計と実収支の累計を作る */
export function cumulativeSeries(rs: PlayRecord[]) {
  const evRs = sortChrono(rs).filter((r) => r.ev != null);
  const ev: number[] = [0];
  const actual: number[] = [0];
  for (const r of evRs) {
    ev.push(ev[ev.length - 1] + (r.ev ?? 0));
    actual.push(actual[actual.length - 1] + profitOf(r));
  }
  return { ev, actual };
}
