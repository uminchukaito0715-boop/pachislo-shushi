import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

describe('前回の内容ですぐ開く', () => {
  it('キャッシュで先に表示し、読み込み中に記録したものも消さずに送る', async () => {
    const { db } = await import('./db');
    const { initRemote, getSyncState } = await import('./remote');
    // 前回の内容（端末に覚えておいたもの）
    localStorage.setItem(
      'pachislo-shushi-cache-v1',
      JSON.stringify({
        stores: [],
        machines: [{ id: 'm001', name: '北斗', aims: [] }],
        records: [{ id: 'old', date: '2026-12-01', storeId: null, machineId: null, aimId: null, startGame: null, invest: 1000, payout: 0, ev: null, memo: '', createdAt: 1, source: 'app' }],
        kv: {},
      }),
    );
    // claude.ai 側（読み込みに時間がかかる）
    const docs = new Map<string, Record<string, unknown>>([
      ['machines/m001', { id: 'm001', name: '北斗', aims: [] }],
      ['records/2026-12', { month: '2026-12', items: [{ id: 'old', date: '2026-12-01', invest: 1000, payout: 0, createdAt: 1 }, { id: 'phone', date: '2026-12-02', invest: 0, payout: 5000, createdAt: 2 }] }],
    ]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const snap = (path: string) => ({ id: path.split('/').pop(), exists: docs.has(path), data: () => docs.get(path), metadata: { fromCache: false } });
    const api = {
      doc: (path: string) => ({
        get: async () => (await gate, snap(path)),
        set: async (d: Record<string, unknown>) => void docs.set(path, JSON.parse(JSON.stringify(d))),
        delete: async () => void docs.delete(path),
      }),
      collection: (c: string) => ({
        get: async () => {
          await gate;
          const list = [...docs.keys()].filter((k) => k.startsWith(c + '/')).map(snap);
          return { docs: list };
        },
      }),
    };
    (window as unknown as { claude: unknown }).claude = { use: async (n: string) => (n === 'db' ? api : null) };

    const done = initRemote();
    await new Promise((r) => setTimeout(r, 50));
    // まだ claude.ai から読み終わっていないが、前回の内容で表示できている
    expect(getSyncState().phase).toBe('ready');
    expect(getSyncState().syncing).toBe(true);
    expect(await db.records.get('old')).toBeTruthy();

    // 読み込み中に記録（11月）
    await db.records.add({ id: 'new', date: '2026-11-30', storeId: null, machineId: 'm001', aimId: null, startGame: null, invest: 3000, payout: 9000, ev: null, memo: '', createdAt: 3, source: 'app' });
    await new Promise((r) => setTimeout(r, 500));
    expect(docs.has('records/2026-11')).toBe(false); // 読み終わるまで送らない

    release();
    await done;
    await new Promise((r) => setTimeout(r, 1200));
    expect(getSyncState().syncing).toBe(false);
    // 別の端末で入れた記録も入り、読み込み中の記録も残って送られている
    expect(await db.records.get('phone')).toBeTruthy();
    expect(await db.records.get('new')).toBeTruthy();
    expect((docs.get('records/2026-11') as { items: { id: string }[] }).items.map((x) => x.id)).toEqual(['new']);
  });
});
