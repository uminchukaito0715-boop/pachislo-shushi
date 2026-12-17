/**
 * Artifact 版の保存先。
 *
 * 画面はこれまでどおり端末内のデータベース（Dexie）を読み書きし、
 * その変更をここで claude.ai 側のデータベース（db capability）へ送る。
 * 起動時は claude.ai 側の内容を正として端末内に読み込む。
 *
 * claude.ai 側の形:
 *   stores/<店ID>        店 1件
 *   machines/<機種ID>    機種 1件（狙い目と期待値を含む）
 *   records/<YYYY-MM>    その月の記録 {month, items: 記録[]}（件数の上限があるので月ごとにまとめる）
 *   meta/kv              前回の店・機種、稼働中の記録など {values: {...}}
 */
import { db, type Machine, type PlayRecord, type Store } from './db';

export const IS_ARTIFACT = import.meta.env.MODE === 'artifact';
/** ほかのサイトのページを取ってくるサーバー関数があるか（開発中、または置き場所に関数を置いたとき） */
export const CAN_FETCH_PAGES = !IS_ARTIFACT && (import.meta.env.DEV || import.meta.env.VITE_FETCH_SERVER === '1');

/* eslint-disable @typescript-eslint/no-explicit-any */
type RemoteDb = any;
type ClaudeGlobal = { use(name: string): Promise<any> };
const claudeGlobal = () => (window as unknown as { claude?: ClaudeGlobal }).claude;

export type SyncState = {
  phase: 'loading' | 'ready' | 'unavailable';
  pending: number;
  error: string | null;
  /** 前回の内容で表示していて、最新の内容を読み込み中 */
  syncing: boolean;
};

let state: SyncState = { phase: 'loading', pending: 0, error: null, syncing: true };
const listeners = new Set<(s: SyncState) => void>();
const setState = (p: Partial<SyncState>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l(state));
};
export const getSyncState = () => state;
export function subscribeSync(fn: (s: SyncState) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let remote: RemoteDb | null = null;
let applying = false;
const dirty = { stores: new Set<string>(), machines: new Set<string>(), months: new Set<string>(), kv: false };
const pendingCount = () => dirty.stores.size + dirty.machines.size + dirty.months.size + (dirty.kv ? 1 : 0);

const month = (date: string) => date.slice(0, 7);

/** claude.ai 側から全部読み込み、端末内のデータベースを置き換える */
async function pull() {
  const [s, m, r, k] = await Promise.all([
    remote.collection('stores').get(),
    remote.collection('machines').get(),
    remote.collection('records').get(),
    remote.doc('meta/kv').get(),
  ]);
  const stores = s.docs.map((d: any) => d.data() as Store);
  const machines = m.docs.map((d: any) => d.data() as Machine);
  // 省いた項目は既定値で埋める（まとめて入れたデータは項目を省いて小さくしてある）
  const records: PlayRecord[] = r.docs.flatMap((d: any) =>
    ((d.data()?.items as Partial<PlayRecord>[]) ?? []).map(
      (x): PlayRecord => ({
        id: "",
        date: "",
        storeId: null,
        machineId: null,
        aimId: null,
        startGame: null,
        ev: null,
        memo: '',
        source: 'app',
        createdAt: 0,
        invest: 0,
        payout: 0,
        ...(x as Partial<PlayRecord>),
      }),
    ),
  );
  const kvValues = (k.exists ? (k.data()?.values as Record<string, unknown>) : null) ?? {};
  await replaceLocal({ stores, machines, records, kv: kvValues }, true);
}

interface Snapshot {
  stores: Store[];
  machines: Machine[];
  records: PlayRecord[];
  kv: Record<string, unknown>;
  /** まだ claude.ai に送れていなかった変更（次に開いたとき送る） */
  pending?: { stores: string[]; machines: string[]; months: string[]; kv: boolean };
}

/**
 * 端末内のデータベースを中身ごと入れ替える。
 * keepDirty のときは、まだ claude.ai に送れていない変更（読み込み中に記録したものなど）を残す。
 */
async function replaceLocal(snap: Snapshot, keepDirty: boolean) {
  const keepStores = keepDirty ? dirty.stores : new Set<string>();
  const keepMachines = keepDirty ? dirty.machines : new Set<string>();
  const keepMonths = keepDirty ? dirty.months : new Set<string>();
  const keepKv = keepDirty && dirty.kv;
  applying = true;
  try {
    await db.transaction('rw', db.stores, db.machines, db.records, db.kv, async () => {
      await db.stores.filter((x) => !keepStores.has(x.id)).delete();
      await db.machines.filter((x) => !keepMachines.has(x.id)).delete();
      await db.records.filter((x) => !keepMonths.has(month(x.date))).delete();
      await db.stores.bulkPut(snap.stores.filter((x) => !keepStores.has(x.id)).map((x) => structuredClone(x)));
      await db.machines.bulkPut(snap.machines.filter((x) => !keepMachines.has(x.id)).map((x) => structuredClone(x)));
      await db.records.bulkPut(snap.records.filter((x) => !keepMonths.has(month(x.date))).map((x) => structuredClone(x)));
      if (!keepKv) {
        await db.kv.clear();
        await db.kv.bulkPut(Object.entries(snap.kv).map(([key, value]) => ({ key, value: structuredClone(value) })));
      }
    });
  } finally {
    applying = false;
  }
}

// ---------- 前回の内容を端末に覚えておく（次に開いたときすぐ画面を出すため） ----------
const CACHE_KEY = 'pachislo-shushi-cache-v1';

function loadCache(): Snapshot | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Snapshot;
    return Array.isArray(s.records) && Array.isArray(s.machines) ? s : null;
  } catch {
    return null;
  }
}

let cacheTimer: number | undefined;
/** 少し待ってまとめて保存（何度も書かない） */
function saveCacheSoon() {
  window.clearTimeout(cacheTimer);
  cacheTimer = window.setTimeout(async () => {
    try {
      const [stores, machines, records, kv] = await Promise.all([db.stores.toArray(), db.machines.toArray(), db.records.toArray(), db.kv.toArray()]);
      const pending = { stores: [...dirty.stores], machines: [...dirty.machines], months: [...dirty.months], kv: dirty.kv };
      const text = JSON.stringify({ stores, machines, records, kv: Object.fromEntries(kv.map((x) => [x.key, x.value])), pending });
      if (text.length < 4_000_000) window.localStorage.setItem(CACHE_KEY, text);
    } catch {
      /* 覚えておけなくても動作には困らない */
    }
  }, 800);
}

let flushTimer: number | undefined;
let flushing = false;
let retryMs = 3000;

let pulled = false;

function scheduleFlush(delay = 400) {
  setState({ pending: pendingCount() });
  saveCacheSoon();
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(flush, delay);
}

/** たまった変更を claude.ai 側へ送る（同じ文書へは1回ずつ） */
async function flush() {
  // claude.ai 側を読み終わるまでは送らない（古い内容で上書きしないため）
  if (!remote || !pulled || flushing) return;
  flushing = true;
  try {
    for (const id of [...dirty.stores]) {
      dirty.stores.delete(id);
      try {
        const v = await db.stores.get(id);
        if (v) await remote.doc(`stores/${id}`).set(structuredClone(v));
        else await remote.doc(`stores/${id}`).delete();
      } catch (e) {
        dirty.stores.add(id);
        throw e;
      }
    }
    for (const id of [...dirty.machines]) {
      dirty.machines.delete(id);
      try {
        const v = await db.machines.get(id);
        if (v) await remote.doc(`machines/${id}`).set(structuredClone(v));
        else await remote.doc(`machines/${id}`).delete();
      } catch (e) {
        dirty.machines.add(id);
        throw e;
      }
    }
    for (const ym of [...dirty.months]) {
      dirty.months.delete(ym);
      try {
        const items = (await db.records.where('date').between(`${ym}-01`, `${ym}-31￿`, true, true).toArray()).sort((a, b) => a.createdAt - b.createdAt);
        if (items.length) await remote.doc(`records/${ym}`).set({ month: ym, items: structuredClone(items) });
        else await remote.doc(`records/${ym}`).delete();
      } catch (e) {
        dirty.months.add(ym);
        throw e;
      }
    }
    if (dirty.kv) {
      dirty.kv = false;
      try {
        const all = await db.kv.toArray();
        await remote.doc('meta/kv').set({ values: Object.fromEntries(all.map((x) => [x.key, structuredClone(x.value ?? null)])) });
      } catch (e) {
        dirty.kv = true;
        throw e;
      }
    }
    retryMs = 3000;
    setState({ pending: pendingCount(), error: null });
    saveCacheSoon();
  } catch (e) {
    const code = (e as { code?: string })?.code;
    const msg =
      code === 'quota_exceeded'
        ? 'claude.ai 側の保存できる量がいっぱいです。'
        : code === 'revoked' || code === 'not_granted'
          ? 'claude.ai に保存できなくなりました。ページを開き直してください。'
          : '保存できていない変更があります。電波のある所で自動で送り直します。';
    setState({ pending: pendingCount(), error: msg });
    window.setTimeout(() => scheduleFlush(0), retryMs);
    retryMs = Math.min(retryMs * 2, 60000);
  } finally {
    flushing = false;
    if (pendingCount() && !state.error) scheduleFlush();
  }
}

function installHooks() {
  const markStore = (id: string) => {
    if (applying) return;
    dirty.stores.add(id);
    scheduleFlush();
  };
  const markMachine = (id: string) => {
    if (applying) return;
    dirty.machines.add(id);
    scheduleFlush();
  };
  const markMonth = (date?: string) => {
    if (applying || !date) return;
    dirty.months.add(month(date));
    scheduleFlush();
  };
  db.stores.hook('creating', (key, obj) => markStore(String(key ?? obj.id)));
  db.stores.hook('updating', (_m, key) => markStore(String(key)));
  db.stores.hook('deleting', (key) => markStore(String(key)));
  db.machines.hook('creating', (key, obj) => markMachine(String(key ?? obj.id)));
  db.machines.hook('updating', (_m, key) => markMachine(String(key)));
  db.machines.hook('deleting', (key) => markMachine(String(key)));
  db.records.hook('creating', (_k, obj) => markMonth(obj.date));
  db.records.hook('updating', (mods, _k, obj) => {
    markMonth(obj.date);
    const nd = (mods as Partial<PlayRecord>).date;
    if (typeof nd === 'string') markMonth(nd);
  });
  db.records.hook('deleting', (_k, obj) => markMonth(obj?.date));
  const markKv = () => {
    if (applying) return;
    dirty.kv = true;
    scheduleFlush();
  };
  db.kv.hook('creating', markKv);
  db.kv.hook('updating', markKv);
  db.kv.hook('deleting', markKv);
}

let initPromise: Promise<SyncState> | null = null;
/** 起動時に呼ぶ。claude.ai 側のデータベースにつなぎ、中身を読み込む（何度呼んでも1回だけ） */
export function initRemote(): Promise<SyncState> {
  initPromise ??= doInit();
  return initPromise;
}

async function doInit(): Promise<SyncState> {
  // 前回の内容があれば、それですぐ画面を出す。最新の内容は裏で読み込む
  const cache = loadCache();
  if (cache) {
    await replaceLocal(cache, false);
    // 前回送れなかった変更を、送る予定に戻す
    cache.pending?.stores.forEach((x) => dirty.stores.add(x));
    cache.pending?.machines.forEach((x) => dirty.machines.add(x));
    cache.pending?.months.forEach((x) => dirty.months.add(x));
    if (cache.pending?.kv) dirty.kv = true;
    installHooks();
    setState({ phase: 'ready', error: null });
  }

  const c = claudeGlobal();
  try {
    remote = c ? await c.use('db') : null;
  } catch {
    remote = null;
  }
  if (!remote) {
    const error = c ? 'claude.ai にログインした状態で開いてください。記録を保存できません。' : 'claude.ai の中で開いてください。';
    setState(cache ? { error } : { phase: 'unavailable', error });
    return state;
  }
  try {
    await pull();
  } catch (e) {
    const error = `記録を読み込めませんでした（${(e as { code?: string })?.code ?? 'エラー'}）。少し待ってから開き直してください。`;
    setState(cache ? { error } : { phase: 'unavailable', error });
    if (!cache) remote = null;
    return state;
  }
  pulled = true;
  if (!cache) installHooks();
  setState({ phase: 'ready', error: null, syncing: false });
  saveCacheSoon();
  // 読み込み中に記録したものがあれば送る
  if (pendingCount()) scheduleFlush(0);
  // ページを閉じる前に送り切れるよう、見えなくなったら急いで送る
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && pendingCount()) flush();
  });
  return state;
}

/** CSV をファイルとして渡す（Artifact では downloads を使う） */
export async function saveFile(filename: string, text: string): Promise<'saved' | 'declined' | 'unavailable'> {
  const c = claudeGlobal();
  const dl = c ? await c.use('downloads').catch(() => null) : null;
  if (!dl) return 'unavailable';
  try {
    await dl.save({ filename, data: text });
    return 'saved';
  } catch (e) {
    const code = (e as { code?: string })?.code;
    return code === 'declined' ? 'declined' : 'unavailable';
  }
}
