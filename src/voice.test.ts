import { describe, expect, it } from 'vitest';
import { parseJapaneseNumber, parseVoice, nameKey } from './voice';
import type { Machine, Store } from './db';

const machines: Machine[] = [
  { id: 'm001', name: 'スマスロ北斗の拳', aims: [{ id: 'a001', name: 'ゾーン狙い', ev: 10000 }, { id: 'a002', name: '天井狙い', ev: 8000 }] },
  { id: 'm027', name: 'スマスロ 北斗の拳 転生の章2', aims: [] },
  { id: 'm010', name: 'L 東京喰種', aims: [] },
  { id: 'm007', name: 'キングハナハナ-30', aims: [] },
  { id: 'm037', name: 'Ｌパチスロ ゴジラ対エヴァンゲリオン ２', aims: [] },
  { id: 'm013', name: 'スマスロモンキーターンV', aims: [] },
  { id: 'm003', name: 'Lアサルトリリィ', aims: [] },
];
const stores: Store[] = [
  { id: 's1', name: 'MEGAコンコルド1280稲沢店', url: '', machineIds: ['m001', 'm010'], lastImportedAt: null },
  { id: 's2', name: 'ZENT稲沢店', url: '', machineIds: ['m001'], lastImportedAt: null },
  { id: 's3', name: 'キング観光サウザンド名古屋駅柳橋店', url: '', machineIds: ['m007'], lastImportedAt: null },
];
const today = new Date(2026, 11, 17);
const p = (t: string) => parseVoice(t, { machines, stores, storeId: 's2', today });

describe('数字の読み取り', () => {
  it.each([
    ['千', 1000],
    ['5千', 5000],
    ['1万5千', 15000],
    ['一万五千', 15000],
    ['2万3千5百', 23500],
    ['15,000', 15000],
    ['１５０００', 15000],
    ['1.5万', 15000],
    ['万', 10000],
    ['三千円', 3000],
    ['12万1700', 121700],
  ])('%s → %d', (s, v) => expect(parseJapaneseNumber(s)).toBe(v));
  it('読めないもの', () => {
    expect(parseJapaneseNumber('ほくと')).toBeNull();
    expect(parseJapaneseNumber('')).toBeNull();
  });
});

describe('稼働中の短い言葉', () => {
  it('千円 → 投資に足す', () => expect(p('千円')).toMatchObject({ investAdd: 1000 }));
  it('5千円入れた', () => expect(p('5千円入れた')).toMatchObject({ investAdd: 5000 }));
  it('回収 2万3千', () => {
    const r = p('回収 2万3千');
    expect(r.payout).toBe(23000);
    expect(r.investAdd).toBeUndefined();
  });
  it('回収は12000円', () => expect(p('回収は12000円').payout).toBe(12000));
  it('回収なし', () => expect(p('回収なし').payout).toBe(0));
  it('開始450G', () => expect(p('開始450G')).toMatchObject({ startGame: 450 }));
  it('320ゲームから', () => {
    const r = p('320ゲームから');
    expect(r.startGame).toBe(320);
    expect(r.investAdd).toBeUndefined();
  });
  it('終わり', () => expect(p('終わり').finish).toBe(true));
  it('回収3万で終わり', () => expect(p('回収3万で終わり')).toMatchObject({ payout: 30000, finish: true }));
});

describe('機種', () => {
  it('北斗 → スマスロ北斗の拳（短い名前を優先）', () => expect(p('北斗').machineId).toBe('m001'));
  it('北斗の拳 転生 → 転生の章', () => expect(p('北斗の拳 転生').machineId).toBe('m027'));
  it('東京喰種', () => expect(p('東京喰種').machineId).toBe('m010'));
  it('カタカナ・ひらがなの違い', () => expect(p('あさるとりりぃ').machineId).toBe('m003'));
  it('ゴジラ（機種名の数字を金額と取り違えない）', () => {
    const r = p('ゴジラ エヴァンゲリオン2');
    expect(r.machineId).toBe('m037');
    expect(r.investAdd).toBeUndefined();
  });
  it('キングハナハナを店と取り違えない', () => {
    const r = p('キングハナハナ');
    expect(r.machineId).toBe('m007');
    expect(r.storeId).toBeUndefined();
  });
  it('狙い目も拾う', () => expect(p('北斗 ゾーン')).toMatchObject({ machineId: 'm001', aimId: 'a001' }));
  it('関係ない言葉は何も選ばない', () => expect(p('こんにちは').machineId).toBeUndefined());
  it('頭の文字を落とした名前', () => expect(nameKey('スマスロ北斗の拳')).toBe('北斗の拳'));
});

describe('まとめて1件', () => {
  it('昨日 コンコルド 北斗 投資1万5千 回収3万2千', () => {
    const r = p('昨日 コンコルド 北斗 投資1万5千 回収3万2千');
    expect(r).toMatchObject({ date: '2026-12-16', storeId: 's1', machineId: 'm001', investSet: 15000, payout: 32000 });
    expect(r.investAdd).toBeUndefined();
  });
  it('12月10日 キング観光 キングハナハナ 投資5000 回収なし', () => {
    const r = p('12月10日 キング観光 キングハナハナ 投資5000 回収なし');
    expect(r).toMatchObject({ date: '2026-12-10', storeId: 's3', machineId: 'm007', investSet: 5000, payout: 0 });
  });
  it('句読点つきの音声入力', () => {
    const r = p('北斗、投資、一万五千円、回収、三万二千円。');
    expect(r).toMatchObject({ machineId: 'm001', investSet: 15000, payout: 32000 });
  });
});
