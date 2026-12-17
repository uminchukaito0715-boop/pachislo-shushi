import Dexie, { type EntityTable } from 'dexie';
import { indexedDB as memoryIDB, IDBKeyRange as memoryKeyRange } from 'fake-indexeddb';

export interface Aim {
  id: string;
  name: string;
  /** 1回あたりの期待値（円） */
  ev: number;
}

export interface Machine {
  id: string;
  name: string;
  aims: Aim[];
}

export interface Store {
  id: string;
  name: string;
  url: string;
  machineIds: string[];
  lastImportedAt: number | null;
  /** 交換率。1,000円になるメダルの枚数（等価=50、5.6枚交換=56）。未設定なら等価 */
  coinsPer1000?: number;
  /** 貸し。1,000円で借りられるメダルの枚数（46枚貸しなら46）。未設定なら等価 */
  lendPer1000?: number;
}

export const DEFAULT_COINS_PER_1000 = 50;
export const coinRate = (s?: Pick<Store, 'coinsPer1000'> | null) => s?.coinsPer1000 || DEFAULT_COINS_PER_1000;
export const lendRate = (s?: Pick<Store, 'lendPer1000'> | null) => s?.lendPer1000 || DEFAULT_COINS_PER_1000;
/** 「46枚貸し / 50枚交換」の形。同じなら「50枚 等価」 */
export const rateLabel = (s?: Pick<Store, 'coinsPer1000' | 'lendPer1000'> | null) =>
  lendRate(s) === coinRate(s) ? `${coinRate(s)}枚 等価` : `${lendRate(s)}枚貸し/${coinRate(s)}枚交換`;
/** メダルの枚数を、店の交換率で円にする（1円未満は切り捨て） */
export const coinsToYen = (coins: number, rate: number) => Math.floor((coins * 1000) / rate);

/** 全部のデータを消す（元に戻せない） */
export async function resetAll() {
  await db.transaction('rw', db.stores, db.machines, db.records, db.kv, async () => {
    // clear() だと同期用のフックが動かないので、1件ずつ消す
    for (const t of [db.stores, db.machines, db.records, db.kv] as const) {
      await (t as typeof db.kv).bulkDelete((await t.toCollection().primaryKeys()) as string[]);
    }
  });
}

export interface PlayRecord {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  storeId: string | null;
  machineId: string | null;
  aimId: string | null;
  startGame: number | null;
  invest: number;
  payout: number;
  /** 期待値。pRecord取り込みなど不明なときは null */
  ev: number | null;
  memo: string;
  createdAt: number;
  source: 'app' | 'precord' | 'csv';
}

export interface KV {
  key: string;
  value: unknown;
}

// Artifact では端末のIndexedDBが使えないことがあるので、メモリ上のデータベースを使う（中身は claude.ai 側が正）
const dexieOptions = import.meta.env.MODE === 'artifact' ? { indexedDB: memoryIDB, IDBKeyRange: memoryKeyRange } : undefined;

export const db = new Dexie('pachislo-shushi', dexieOptions) as Dexie & {
  stores: EntityTable<Store, 'id'>;
  machines: EntityTable<Machine, 'id'>;
  records: EntityTable<PlayRecord, 'id'>;
  kv: EntityTable<KV, 'key'>;
};

db.version(1).stores({
  stores: 'id, name',
  machines: 'id, name',
  records: 'id, date, storeId, machineId, createdAt',
  kv: 'key',
});

export const newId = () =>
  (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

export const profitOf = (r: Pick<PlayRecord, 'invest' | 'payout'>) => r.payout - r.invest;

export async function getKV<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined;
}
export async function setKV(key: string, value: unknown) {
  await db.kv.put({ key, value });
}

/** 同じ名前の機種は店をまたいで共通。なければ作る */
export async function findOrCreateMachine(name: string): Promise<Machine> {
  const clean = name.trim();
  const hit = await db.machines.where('name').equals(clean).first();
  if (hit) return hit;
  const m: Machine = { id: newId(), name: clean, aims: [] };
  await db.machines.add(m);
  return m;
}

export async function findOrCreateStore(name: string): Promise<Store> {
  const clean = name.trim();
  const hit = await db.stores.where('name').equals(clean).first();
  if (hit) return hit;
  const s: Store = { id: newId(), name: clean, url: '', machineIds: [], lastImportedAt: null };
  await db.stores.add(s);
  return s;
}

/** 店に機種を追加（なければ機種も作る） */
export async function addMachineToStore(storeId: string, machineName: string): Promise<Machine> {
  const m = await findOrCreateMachine(machineName);
  await db.transaction('rw', db.stores, async () => {
    const s = await db.stores.get(storeId);
    if (s && !s.machineIds.includes(m.id)) {
      await db.stores.update(storeId, { machineIds: [...s.machineIds, m.id] });
    }
  });
  return m;
}
