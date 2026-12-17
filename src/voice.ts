/**
 * 話した言葉（音声入力で入った文字）を読み取って、記録の操作に変える。
 *
 * 例:
 *   「千円」「5千円入れた」      → 投資に足す
 *   「投資 1万5千」             → 投資を 15,000 にする
 *   「回収 2万3千」             → 回収を 23,000 にする
 *   「開始 450」「450G」        → 開始ゲーム数
 *   「終わり」「保存」           → 終了して保存
 *   「北斗」                    → 機種
 *   「昨日 ZENT 北斗 投資1万5千 回収3万2千」 → まとめて1件
 */
import type { Machine, Store } from './db';

export interface VoiceResult {
  /** 投資に足す額（「千円」など、何の額か言っていないもの） */
  investAdd?: number;
  /** 投資の合計（「投資◯円」） */
  investSet?: number;
  payout?: number;
  startGame?: number;
  finish?: boolean;
  date?: string;
  storeId?: string;
  machineId?: string;
  aimId?: string;
  /** 読み取れなかった言葉 */
  rest: string;
}

// ---------------- 数字 ----------------

const KANJI_DIGIT: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 壱: 1, 弐: 2 };
const SMALL_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** 「1万5千」「一万五千」「15,000」「1.5万」「千」「5百」などを数にする。読めなければ null */
export function parseJapaneseNumber(src: string): number | null {
  const s = src.normalize('NFKC').replace(/[,，\s]/g, '').replace(/円$/, '');
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  let total = 0;
  let section = 0; // 万より下の部分
  let num: number | null = null; // 直前の数字
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    const m = s.slice(i).match(/^\d+(\.\d+)?/);
    if (m) {
      num = Number(m[0]);
      i += m[0].length;
      continue;
    }
    if (ch in KANJI_DIGIT) {
      num = (num ?? 0) * 10 + KANJI_DIGIT[ch];
      i++;
      continue;
    }
    if (ch in SMALL_UNIT) {
      section += (num ?? 1) * SMALL_UNIT[ch];
      num = null;
      i++;
      continue;
    }
    if (ch === '万') {
      total += (section + (num ?? (section ? 0 : 1))) * 10000;
      section = 0;
      num = null;
      i++;
      continue;
    }
    return null;
  }
  const v = total + section + (num ?? 0);
  return Number.isFinite(v) ? Math.round(v) : null;
}

/** 文中の金額らしい部分（数字・漢数字・万千百）の正規表現 */
const AMOUNT = '((?:[0-9０-９.,，]+|[〇零一二三四五六七八九壱弐十百千万])+)';

// ---------------- 機種・店の名前合わせ ----------------

const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** 比べやすい形に。頭の「スマスロ」「L」などは機種名の本体ではないので落とす */
export function nameKey(name: string) {
  let s = name.normalize('NFKC').toLowerCase();
  s = s.replace(/^(スマスロ|スマート沖スロ|パチスロ|lパチスロ|lbパチスロ|スロット|a-slot\+|s|l|e|p)\s*/i, '');
  s = toHiragana(s);
  return s.replace(/[\s・\-‐～〜~!！?？:：.。、,「」『』()（）【】]/g, '');
}

/** 2つの文字列の、いちばん長く一致する部分の長さ */
function longestCommon(a: string, b: string) {
  let best = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
      if (k > best) best = k;
    }
  }
  return best;
}

interface Candidate {
  id: string;
  key: string;
}

/** 話した言葉にいちばん合う名前を探す。合うものがなければ null */
function bestMatch(text: string, list: Candidate[], prefer: (id: string) => number = () => 0, minLen = 2): { id: string; len: number } | null {
  const t = nameKey(text);
  if (t.length < 2) return null;
  // 区切って話した言葉（「北斗」など）。名前にまるごと入っていれば2文字でも当てる
  const words = text.split(/\s+/).map(nameKey).filter((w) => w.length >= 2);
  let best: { id: string; score: number; len: number } | null = null;
  for (const c of list) {
    if (!c.key) continue;
    const len = longestCommon(t, c.key);
    const whole = words.some((w) => w.length === len && c.key.includes(w));
    // 3文字以上一致するか、話した言葉がまるごと名前に入っていること
    if (len < minLen || (len < Math.min(c.key.length, 3) && !whole)) continue;
    // 一致が長いほど、名前の中で占める割合が大きいほど、よく打つ機種ほど上
    const score = len * 10 + (len / c.key.length) * 5 + prefer(c.id);
    if (!best || score > best.score) best = { id: c.id, score, len };
  }
  return best && { id: best.id, len: best.len };
}

// ---------------- 日付 ----------------

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseDate(text: string, today: Date): { date: string; matched: string } | null {
  const rel: [RegExp, number][] = [
    [/一昨日|おととい/, -2],
    [/昨日|きのう/, -1],
    [/今日|きょう/, 0],
  ];
  for (const [re, d] of rel) {
    const m = text.match(re);
    if (m) {
      const t = new Date(today);
      t.setDate(t.getDate() + d);
      return { date: ymd(t), matched: m[0] };
    }
  }
  const md = text.normalize('NFKC').match(/(\d{1,2})月(\d{1,2})日/);
  if (md) {
    let y = today.getFullYear();
    const mo = Number(md[1]);
    const day = Number(md[2]);
    // 先の日付なら去年のこと
    if (new Date(y, mo - 1, day) > today) y -= 1;
    return { date: ymd(new Date(y, mo - 1, day)), matched: md[0] };
  }
  return null;
}

// ---------------- まとめて読み取る ----------------

export function parseVoice(
  input: string,
  ctx: { machines: Machine[]; stores: Store[]; storeId?: string | null; machineCounts?: Map<string, number>; today?: Date },
): VoiceResult {
  const today = ctx.today ?? new Date();
  let text = input.normalize('NFKC').replace(/[、。,，．]/g, ' ').trim();
  const r: VoiceResult = { rest: '' };
  const cut = (s: string) => {
    text = text.replace(s, ' ');
  };

  // 日付
  const d = parseDate(text, today);
  if (d) {
    r.date = d.date;
    cut(d.matched);
  }

  // 店
  const store = bestMatch(
    text,
    ctx.stores.map((s) => ({ id: s.id, key: nameKey(s.name.replace(/店$/, '')) })),
    undefined,
    // 「キングハナハナ」の「キング」を店と取り違えないよう、店は4文字以上一致したときだけ
    4,
  );
  if (store) {
    r.storeId = store.id;
    const s = ctx.stores.find((x) => x.id === store.id)!;
    // 店の名前に当たった部分は機種探しから外す
    for (const w of text.split(/\s+/)) if (w && longestCommon(nameKey(w), nameKey(s.name)) >= 4) cut(w);
  }

  // 終わり
  const fin = text.match(/(終わり|おわり|終了|しゅうりょう|保存|ほぞん|記録して)/);
  if (fin) {
    r.finish = true;
    cut(fin[0]);
  }

  // 回収
  const pay = text.match(new RegExp(`(回収|かいしゅう|換金|交換|流し|払い出し)\\s*(は|が)?\\s*${AMOUNT}\\s*円?`));
  if (pay) {
    const v = parseJapaneseNumber(pay[3]);
    if (v != null) {
      r.payout = v;
      cut(pay[0]);
    }
  }
  // 「回収なし」「ゼロ」
  const payNone = text.match(/(回収|かいしゅう)\s*(なし|無し|ゼロ|0)/);
  if (payNone && r.payout == null) {
    r.payout = 0;
    cut(payNone[0]);
  }

  // 投資（合計）
  const inv = text.match(new RegExp(`(投資|とうし|使った|つかった)\\s*(は|が)?\\s*${AMOUNT}\\s*円?`));
  if (inv) {
    const v = parseJapaneseNumber(inv[3]);
    if (v != null) {
      r.investSet = v;
      cut(inv[0]);
    }
  }

  // 開始ゲーム数（「開始 450」「450G」「450ゲーム」）
  const st = text.match(new RegExp(`(開始|かいし|スタート)\\s*${AMOUNT}\\s*(g|G|ゲーム|じー)?`)) ?? text.match(new RegExp(`${AMOUNT}\\s*(g|G|ゲーム)(から)?`));
  if (st) {
    const raw = st[0].match(new RegExp(AMOUNT))?.[1];
    const v = raw ? parseJapaneseNumber(raw) : null;
    if (v != null) {
      r.startGame = v;
      cut(st[0]);
    }
  }

  // 何の額か言っていない金額 → 投資に足す（「千円」「5千円入れた」「追加2千」）
  if (r.investSet == null) {
    for (const add of text.matchAll(new RegExp(`(追加|ついか|プラス)?\\s*${AMOUNT}\\s*円?\\s*(入れた|いれた|追加|ついか|投資)?`, 'g'))) {
      const v = parseJapaneseNumber(add[2]);
      // 「千」だけ・「万」だけも通す。機種名の「2」「30」のような小さい数は金額とみなさない
      if (v != null && v >= 100) {
        r.investAdd = v;
        cut(add[0]);
        break;
      }
    }
  }

  // 機種（今の店の機種とよく打つ機種を少し優先）
  const inStore = new Set(ctx.stores.find((s) => s.id === (r.storeId ?? ctx.storeId))?.machineIds ?? []);
  const m = bestMatch(
    text,
    ctx.machines.map((x) => ({ id: x.id, key: nameKey(x.name) })),
    (id) => (inStore.has(id) ? 2 : 0) + Math.min(3, ctx.machineCounts?.get(id) ?? 0),
  );
  if (m) {
    r.machineId = m.id;
    const machine = ctx.machines.find((x) => x.id === m.id)!;
    // 狙い目（「ゾーン狙い」「天井」など）
    const aim = machine.aims.find((a) => {
      const k = nameKey(a.name).replace(/(狙い|ねらい)$/, '');
      return k.length >= 2 && nameKey(text).includes(k);
    });
    if (aim) r.aimId = aim.id;
  }

  r.rest = text.replace(/\s+/g, ' ').trim();
  return r;
}

/** 読み取れたことがあるか */
export const hasAny = (r: VoiceResult) =>
  r.investAdd != null || r.investSet != null || r.payout != null || r.startGame != null || !!r.finish || !!r.date || !!r.storeId || !!r.machineId;
