import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, newId, coinRate, coinsToYen, rateLabel, resetAll, type PlayRecord } from './db';
import { settle } from './tools';
import { previewPRecord, commitPRecord, exportPRecordCsv, exportBackupCsv, importBackupCsv, normalizeDate } from './csv';
import { extractFromText, extractFromHtml, diffWithCurrent } from './extract';
import fetchPage, { robotsAllows } from '../netlify/functions/fetch-page.mts';
import { noFetchSite } from './policy';
import { byAim, byMachine, cumulativeSeries, makeLookup, totals } from './stats';
import { applyKey } from './ui';
import { yen, shortYen, addMonth } from './format';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

const PRECORD = `日付,店舗コード,店舗,メーカー,機種コード,機種,種別,台番号,投資額,回収額,収支,メモ,稼働時間,時給
2026/12/12,,,,,,,,10000,23500,13500,天井,,
2026/12/12,,,,,,,,5000,0,-5000,,,
2026/1/3,,,,,,,,3000,4000,1000,"メモ, カンマあり",,
`;

describe('pRecord', () => {
  it('行ごとに1件、未分類で読み込む', async () => {
    const p = await previewPRecord('﻿' + PRECORD);
    expect(p.rows).toHaveLength(3);
    expect(p.rows[0]).toMatchObject({ date: '2026-12-12', invest: 10000, payout: 23500, memo: '天井', machineId: null, aimId: null, storeId: null, ev: null });
    expect(p.rows[2]).toMatchObject({ date: '2026-01-03', memo: 'メモ, カンマあり' });
    expect(p.from).toBe('2026-01-03');
    expect(p.to).toBe('2026-12-12');
    expect(p.payout - p.invest).toBe(9500);
  });
  it('2回目は同じ内容を飛ばす', async () => {
    await commitPRecord(await previewPRecord(PRECORD));
    const p2 = await previewPRecord(PRECORD);
    expect(p2.rows).toHaveLength(0);
    expect(p2.duplicates).toBe(3);
  });
  it('違うCSVはエラー', async () => {
    await expect(previewPRecord('a,b\n1,2')).rejects.toThrow(/pRecord/);
  });
  it('pRecord形式で書き出すと同じ列・同じ形になり、別の端末で店と機種つきで戻る', async () => {
    const m = { id: newId(), name: 'スマスロ北斗の拳', aims: [{ id: newId(), name: '天井狙い', ev: 8500 }] };
    await db.machines.add(m);
    const s = { id: newId(), name: 'ZENT稲沢店', url: '', machineIds: [], lastImportedAt: null };
    await db.stores.add(s);
    const rec: PlayRecord = { id: newId(), date: '2026-12-14', storeId: s.id, machineId: m.id, aimId: m.aims[0].id, startGame: 412, invest: 15000, payout: 27400, ev: 8500, memo: 'AT, 1回', createdAt: 2, source: 'app' };
    await db.records.add(rec);
    await db.records.add({ ...rec, id: newId(), date: '2026-12-07', storeId: null, machineId: null, aimId: null, ev: null, memo: '', startGame: null, invest: 2000, payout: 0, createdAt: 1 });
    const csv = await exportPRecordCsv();
    expect(csv.split('\n')).toEqual([
      '日付,店舗コード,店舗,メーカー,機種コード,機種,種別,台番号,投資額,回収額,収支,メモ,稼働時間,時給',
      '2026/12/14,"","ZENT稲沢店","","","スマスロ北斗の拳","スロット","",15000,27400,12400,"AT, 1回",0.0,0.0',
      '2026/12/07,"","","","","","","",2000,0,-2000,"",0.0,0.0',
    ]);

    // 同じ端末に読み込んでも増えない
    expect((await previewPRecord(csv)).duplicates).toBe(2);

    await db.delete();
    await db.open();
    const p = await previewPRecord(csv);
    expect(p.rows).toHaveLength(2);
    await commitPRecord(p);
    const m2 = await db.machines.where('name').equals('スマスロ北斗の拳').first();
    const s2 = await db.stores.where('name').equals('ZENT稲沢店').first();
    expect(s2?.machineIds).toEqual([m2!.id]);
    const back = (await db.records.toArray()).sort((a, b) => a.date.localeCompare(b.date));
    expect(back[1]).toMatchObject({ date: '2026-12-14', invest: 15000, payout: 27400, memo: 'AT, 1回', storeId: s2!.id, machineId: m2!.id, aimId: null, ev: null });
    expect(back[0]).toMatchObject({ storeId: null, machineId: null, invest: 2000 });
  });
});

describe('ノリ打ち・交換率・リセット', () => {
  it('2人：自分が全部回収したら相手に半分渡す', () => {
    const s = settle([
      { name: '自分', invest: 10000, payout: 40000 },
      { name: 'A', invest: 5000, payout: 0 },
    ]);
    expect(s.profit).toBe(25000);
    expect(s.share).toBe(12500);
    expect(s.transfers).toEqual([{ from: '自分', to: 'A', amount: 17500 }]);
  });
  it('3人・割り切れない・負け', () => {
    const s = settle([
      { name: '自分', invest: 10000, payout: 0 },
      { name: 'A', invest: 0, payout: 0 },
      { name: 'B', invest: 0, payout: 0 },
    ]);
    expect(s.share).toBe(-3334);
    expect(s.share * 3 + s.rest).toBe(-10000);
    const paid = s.transfers.filter((t) => t.to === '自分').reduce((a, t) => a + t.amount, 0);
    expect(-10000 + paid).toBe(s.share + s.rest);
  });
  it('メダルを円に', () => {
    expect(coinsToYen(1240, 50)).toBe(24800);
    expect(coinsToYen(1000, 56)).toBe(17857);
    expect(coinRate({})).toBe(50);
    expect(coinRate({ coinsPer1000: 56 })).toBe(56);
    expect(rateLabel({})).toBe('50枚 等価');
    expect(rateLabel({ lendPer1000: 46, coinsPer1000: 56 })).toBe('46枚貸し/56枚交換');
  });
  it('すべて消す', async () => {
    await db.stores.add({ id: 's', name: '店', url: '', machineIds: [], lastImportedAt: null, coinsPer1000: 56 });
    await db.kv.put({ key: 'active', value: { x: 1 } });
    await resetAll();
    expect(await db.stores.count()).toBe(0);
    expect(await db.kv.count()).toBe(0);
  });
});

describe('バックアップCSV', () => {
  it('書き出して空の端末に読み込むと元に戻る', async () => {
    const m = { id: newId(), name: 'スマスロ北斗の拳', aims: [{ id: newId(), name: '天井狙い', ev: 8500 }] };
    await db.machines.add(m);
    const s = { id: newId(), name: 'テスト店', url: 'https://example.com/m', machineIds: [m.id], lastImportedAt: 1700000000000, coinsPer1000: 56, lendPer1000: 46 };
    await db.stores.add(s);
    const rec: PlayRecord = { id: newId(), date: '2026-12-14', storeId: s.id, machineId: m.id, aimId: m.aims[0].id, startGame: 412, invest: 15000, payout: 27400, ev: 8500, memo: 'AT 1回', createdAt: 1, source: 'app' };
    await db.records.add(rec);
    await db.records.add({ ...rec, id: newId(), storeId: null, machineId: null, aimId: null, ev: null, memo: '', startGame: null });
    const csv = await exportBackupCsv();

    await db.delete();
    await db.open();
    const r = await importBackupCsv(csv);
    expect(r.records).toBe(2);
    const m2 = await db.machines.where('name').equals('スマスロ北斗の拳').first();
    expect(m2?.aims[0]).toMatchObject({ name: '天井狙い', ev: 8500 });
    const s2 = await db.stores.where('name').equals('テスト店').first();
    expect(s2?.machineIds).toEqual([m2!.id]);
    expect(s2?.url).toBe('https://example.com/m');
    expect(s2?.coinsPer1000).toBe(56);
    expect(s2?.lendPer1000).toBe(46);
    const back = await db.records.get(rec.id);
    expect(back).toMatchObject({ date: '2026-12-14', startGame: 412, invest: 15000, payout: 27400, ev: 8500, memo: 'AT 1回', machineId: m2!.id, storeId: s2!.id });

    // もう一度読んでも増えない
    const again = await importBackupCsv(csv);
    expect(again.records).toBe(0);
    expect(again.skipped).toBe(2);
  });
  it('日付の形', () => {
    expect(normalizeDate('2026/1/2')).toBe('2026-01-02');
    expect(() => normalizeDate('abc')).toThrow();
  });
});

describe('機種名の抜き出し', () => {
  it('貼り付けからメニューや台数を落とす', () => {
    const text = `ホーム
設置機種
スロット
20円スロット
スマスロ北斗の拳（3台）
L東京喰種 5台
・Lヴァルヴレイヴ
パチンコ
P大工の源さん 超韋駄天
e Re:ゼロから始める異世界生活
1
お問い合わせ`;
    expect(extractFromText(text)).toEqual(['スマスロ北斗の拳', 'L東京喰種', 'Lヴァルヴレイヴ', 'P大工の源さん 超韋駄天', 'e Re:ゼロから始める異世界生活']);
  });
  it('台数つきの一覧（P-WORLD形式）から機種名だけを拾う', () => {
    // 台数が同じ行にある形
    const sameLine = `MEGAデモ店
総台数 1280台
4円パチンコ 800台
P大海物語5スペシャル 40台
e牙狼12黄金騎士極限 40台
1円パチンコ
P大海物語5スペシャル 10台
1000円/46枚 480台
沖ドキ!ゴージャス 30Φ 42台
キングハナハナ‐30 40台
チバリヨ2 20台
アクセス`;
    expect(extractFromText(sameLine)).toEqual(['P大海物語5スペシャル', 'e牙狼12黄金騎士極限', '沖ドキ!ゴージャス 30Φ', 'キングハナハナ‐30', 'チバリヨ2']);
    // 台数が次の行にある形
    const nextLine = `スロット
1000円/46枚
沖ドキ!ゴージャス 30Φ
42台
キングハナハナ‐30
40台
L 東京喰種
24台
お問い合わせ`;
    expect(extractFromText(nextLine)).toEqual(['沖ドキ!ゴージャス 30Φ', 'キングハナハナ‐30', 'L 東京喰種']);
  });
  it('P-WORLDはURLから取らない', async () => {
    expect(noFetchSite('https://www.p-world.co.jp/sp/hall.cgi?dir=aichi&file=x')?.name).toBe('P-WORLD');
    expect(noFetchSite('https://example.com/')).toBeNull();
    const res = await fetchPage(new Request('http://localhost/.netlify/functions/fetch-page?url=' + encodeURIComponent('https://www.p-world.co.jp/sp/hall.cgi')));
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe('terms');
  });
  it('HTMLからも拾う', () => {
    const html = `<html><body><nav><a>ホーム</a></nav><ul><li><a href="/m/1">スマスロ北斗の拳</a></li><li><a>L東京喰種</a> <span>4台</span></li></ul><footer>© 店</footer></body></html>`;
    expect(extractFromHtml(html, 'https://example.com')).toEqual(['スマスロ北斗の拳', 'L東京喰種']);
  });
  it('前回との増減', () => {
    const d = diffWithCurrent(['A機種', 'B機種'], ['B機種', 'C機種'], false);
    expect(d.map((x) => [x.name, x.status, x.checked])).toEqual([
      ['A機種', 'new', true],
      ['B機種', 'same', true],
      ['C機種', 'gone', false],
    ]);
  });
});

describe('robots.txt', () => {
  const robots = `User-agent: *
Disallow: /private/
Allow: /private/ok
Disallow: /*.php$

User-agent: Googlebot
Disallow: /`;
  it('禁止・許可を見分ける', () => {
    expect(robotsAllows(robots, '/machines')).toBe(true);
    expect(robotsAllows(robots, '/private/list')).toBe(false);
    expect(robotsAllows(robots, '/private/ok')).toBe(true);
    expect(robotsAllows(robots, '/list.php')).toBe(false);
    expect(robotsAllows(robots, '/list.php?x=1')).toBe(true);
    expect(robotsAllows('User-agent: *\nDisallow: /', '/a')).toBe(false);
    expect(robotsAllows('', '/a')).toBe(true);
  });
});

describe('集計', () => {
  it('狙い目別・機種別・期待値の累計', () => {
    const m1 = { id: 'm1', name: '北斗', aims: [{ id: 'a1', name: '天井狙い', ev: 8000 }] };
    const m2 = { id: 'm2', name: '喰種', aims: [{ id: 'a2', name: '天井狙い', ev: 4000 }] };
    const lk = makeLookup([m1, m2], []);
    const base = { storeId: null, startGame: null, memo: '', source: 'app' as const };
    const rs: PlayRecord[] = [
      { ...base, id: '1', date: '2026-12-01', machineId: 'm1', aimId: 'a1', invest: 10000, payout: 30000, ev: 8000, createdAt: 1 },
      { ...base, id: '2', date: '2026-12-02', machineId: 'm2', aimId: 'a2', invest: 10000, payout: 0, ev: 4000, createdAt: 2 },
      { ...base, id: '3', date: '2026-11-01', machineId: null, aimId: null, invest: 0, payout: 5000, ev: null, createdAt: 3 },
    ];
    const aims = byAim(rs, lk);
    expect(aims[0]).toMatchObject({ label: '天井狙い', count: 2, profit: 10000, wins: 1, ev: 12000 });
    expect(aims[1].label).toBe('未分類');
    expect(byMachine(rs, lk).map((r) => r.label)).toEqual(['北斗', '喰種', '未分類']);
    const s = cumulativeSeries(rs);
    expect(s.ev).toEqual([0, 8000, 12000]);
    expect(s.actual).toEqual([0, 20000, 10000]);
    expect(totals(rs)).toMatchObject({ profit: 15000, ev: 12000, count: 3 });
  });
});

describe('テンキー', () => {
  it('数字の追加と削除', () => {
    expect(applyKey('', '0')).toBe('0');
    expect(applyKey('0', '5')).toBe('5');
    expect(applyKey('12', '00')).toBe('1200');
    expect(applyKey('1200', 'del')).toBe('120');
    expect(applyKey('99999', '1', 5)).toBe('99999');
  });
  it('金額の表示', () => {
    expect(yen(-15000)).toBe('−15,000円');
    expect(yen(12400)).toBe('+12,400円');
  });
});

describe('月の表示', () => {
  it('カレンダーの短い金額と月の移動', () => {
    expect(shortYen(12400)).toBe('+1.2万');
    expect(shortYen(-6000)).toBe('−6千');
    expect(shortYen(30000)).toBe('+3万');
    expect(shortYen(300)).toBe('+1千');
    expect(shortYen(0)).toBe('±0');
    expect(addMonth('2026-12', 1)).toBe('2027-01');
    expect(addMonth('2026-01', -1)).toBe('2025-12');
  });
});
