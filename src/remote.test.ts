import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from './db';
import { initRemote, getSyncState } from './remote';

/** claude.ai の db capability の代わり（メモリ上） */
function fakeRemote(seed: Record<string, Record<string, unknown>>) {
  const docs = new Map(Object.entries(seed));
  const snap = (path: string) => ({ id: path.split('/').pop(), exists: docs.has(path), data: () => docs.get(path), metadata: { fromCache: false, hasPendingWrites: false } });
  return {
    docs,
    api: {
      doc: (path: string) => ({
        get: async () => snap(path),
        set: async (d: Record<string, unknown>) => void docs.set(path, JSON.parse(JSON.stringify(d))),
        delete: async () => void docs.delete(path),
      }),
      collection: (c: string) => ({
        get: async () => {
          const list = [...docs.keys()].filter((k) => k.startsWith(c + '/') && k.split('/').length === 2).map(snap);
          return { docs: list, size: list.length, empty: !list.length, metadata: { fromCache: false } };
        },
      }),
    },
  };
}

describe('Artifact版の保存（claude.ai 側との同期）', () => {
  it('読み込んで、変更を月ごとの文書に送り返す', async () => {
    const r = fakeRemote({
      'stores/s1': { id: 's1', name: 'テスト店', url: '', machineIds: ['m001'], lastImportedAt: null },
      'machines/m001': { id: 'm001', name: 'スマスロ北斗の拳', aims: [{ id: 'a001', name: 'ゾーン狙い', ev: 10000 }] },
      'records/2026-12': { month: '2026-12', items: [{ id: 'p001', date: '2026-12-07', invest: 2000, payout: 0, createdAt: 1, source: 'precord' }] },
      'meta/kv': { values: { lastStoreId: 's1', active: null } },
    });
    (window as unknown as { claude: unknown }).claude = { use: async (n: string) => (n === 'db' ? r.api : null) };

    const st = await initRemote();
    expect(st.phase).toBe('ready');
    const p = await db.records.get('p001');
    // 省いた項目が既定値で埋まっている
    expect(p).toMatchObject({ storeId: null, machineId: null, aimId: null, ev: null, memo: '', invest: 2000, source: 'precord' });
    expect((await db.kv.get('lastStoreId'))?.value).toBe('s1');

    // 追加と、月をまたぐ修正
    await db.records.add({ id: 'n1', date: '2026-11-30', storeId: 's1', machineId: 'm001', aimId: 'a001', startGame: null, invest: 5000, payout: 12000, ev: 10000, memo: '', createdAt: 2, source: 'app' });
    await db.records.update('p001', { date: '2026-11-29' });
    await db.machines.update('m001', { name: '北斗' });
    await new Promise((res) => setTimeout(res, 1200));

    expect(getSyncState().pending).toBe(0);
    expect(r.docs.has('records/2026-12')).toBe(false); // 12月は空になったので消える
    const nov = r.docs.get('records/2026-11') as { items: { id: string }[] };
    expect(nov.items.map((x) => x.id).sort()).toEqual(['n1', 'p001']);
    expect((r.docs.get('machines/m001') as { name: string }).name).toBe('北斗');
  });
});
