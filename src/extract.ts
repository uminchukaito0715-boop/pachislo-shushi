/**
 * 店のページ（HTML）や貼り付けた文字から機種名を抜き出す。
 *
 * 今は店のサイトを特定しない「汎用」の抜き出し方だけ。
 * 店ごとのページの作りを見てから、siteExtractors に専用の抜き出し方を足す。
 */

export interface SiteExtractor {
  /** この抜き出し方を使うURLか */
  match: (url: URL) => boolean;
  extract: (doc: Document) => string[];
}

/** 店のサイトごとの専用の抜き出し方（URLを見て追加する） */
export const siteExtractors: SiteExtractor[] = [];

// 機種名によくある頭の文字（P, e, L, S, スマスロ など）
const MACHINE_HINT = /^(?:[PpeLSＰｅＬＳ]\s?|CR|ＣＲ|スマスロ|パチスロ|ぱちスロ|SLOT|ｽﾏｽﾛ|Lパチスロ|PF|Pフィーバー|e\s?フィーバー|Pスーパー|スロット)/;

// 機種名ではない行（メニューや台数表示など）
const NOISE = [
  /^(ホーム|トップ|TOP|HOME|メニュー|お知らせ|アクセス|店舗情報|営業時間|ログイン|会員|検索|もっと見る|一覧|戻る|次へ|前へ|詳細|閉じる|新台|新台入替|入替|機種一覧|設置機種|パチンコ|スロット|ぱちんこ|パチスロ|台数|メーカー|レート|貸玉|貸メダル)$/,
  /^\d+(台|円|枚|玉|号機)?$/,
  /^[\d.,]+円\s*(パチンコ|スロット|スロ|パチ)?$/,
  /^(\d+(\.\d+)?)\s*(円|スロ|パチ)$/,
  /©|copyright|プライバシー|利用規約|お問い合わせ|Instagram|Twitter|LINE|YouTube/i,
];

const TRAILING = [
  /\s*[（(]\s*\d+\s*台\s*[）)]\s*$/, // （3台）
  /\s*[：:]?\s*\d+\s*台\s*$/, // 3台
  /\s*(NEW|new|NEW!|新台|NEW台)\s*$/,
];

export function cleanName(raw: string): string {
  let s = raw.replace(/[ 　\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^[・●○◆◇■□★☆▶▷>\-–—*\s]+/, '');
  for (const re of TRAILING) s = s.replace(re, '');
  return s.trim();
}

export function looksLikeMachine(s: string, strict: boolean): boolean {
  if (s.length < 2 || s.length > 50) return false;
  if (NOISE.some((re) => re.test(s))) return false;
  if (/^https?:/.test(s)) return false;
  // 日付や時刻だけの行
  if (/^\d{1,4}[/年.-]\d{1,2}/.test(s) || /^\d{1,2}:\d{2}/.test(s)) return false;
  if (strict) return MACHINE_HINT.test(s);
  // 文字を含むこと
  return /[A-Za-zぁ-んァ-ヶ一-龠ｦ-ﾟ]/.test(s);
}

function uniq(names: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    const k = n.replace(/\s/g, '');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}

const DAISUU_ONLY = /^[（(]?\s*\d+\s*台\s*[）)]?$/;
const ENDS_WITH_DAISUU = /\S\s*[（(]?\s*\d+\s*台\s*[）)]?$/;
// 台数がついていても機種ではない行（総台数、レートの見出しなど）
const DAISUU_NOISE = /台数|総台|全\d+台|^(パチンコ|パチスロ|スロット|ぱちんこ|ぱちすろ|\d+(\.\d+)?円|\d+円\/\d+枚)/;

/**
 * 「機種名 42台」のように台数が並ぶ一覧（P-WORLDなど）から機種名だけを拾う。
 * 台数が「42台」だけの行になっているときは、その上の行を機種名とみなす。
 */
export function extractByDaisuu(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/[ 　\t]+/g, ' ').trim()).filter(Boolean);
  const names: string[] = [];
  lines.forEach((line, i) => {
    let raw: string | null = null;
    if (DAISUU_ONLY.test(line)) {
      const prev = lines[i - 1];
      if (prev && !DAISUU_ONLY.test(prev) && !ENDS_WITH_DAISUU.test(prev)) raw = prev;
    } else if (ENDS_WITH_DAISUU.test(line)) {
      raw = line;
    }
    if (!raw) return;
    const name = cleanName(raw);
    if (DAISUU_NOISE.test(name)) return;
    if (looksLikeMachine(name, false)) names.push(name);
  });
  return uniq(names);
}

/** 貼り付けた文字から。台数つきの一覧ならそれを使い、なければ1行1機種としてそれっぽい行を残す */
export function extractFromText(text: string): string[] {
  const byDaisuu = extractByDaisuu(text);
  if (byDaisuu.length >= 3) return byDaisuu;
  const lines = text.split(/\r?\n/).map(cleanName).filter(Boolean);
  const strict = lines.filter((l) => looksLikeMachine(l, true));
  // 頭の文字で見分けられる行が十分あればそれだけ、少なければゆるく拾う
  const picked = strict.length >= Math.max(3, lines.length * 0.2) ? strict : lines.filter((l) => looksLikeMachine(l, false));
  return uniq(picked);
}

/** HTMLから。専用の抜き出し方がなければ、リンク・表・リストの文字から拾う */
export function extractFromHtml(html: string, pageUrl: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,header,footer,nav,iframe,svg').forEach((n) => n.remove());

  let url: URL | null = null;
  try {
    url = new URL(pageUrl);
  } catch {
    /* noop */
  }
  const site = url && siteExtractors.find((x) => x.match(url!));
  if (site) return uniq(site.extract(doc).map(cleanName).filter((s) => s.length > 1));

  const texts: string[] = [];
  doc.querySelectorAll('a, li, td, th, dt, dd, h2, h3, h4, h5, p, span, div').forEach((el) => {
    // 子に要素を持たない（いちばん内側の）文字だけ
    if (el.children.length > 0 && !(el.children.length === 1 && el.children[0].tagName === 'BR')) return;
    const t = el.textContent ?? '';
    for (const part of t.split(/\n/)) texts.push(part);
  });
  return extractFromText(texts.join('\n'));
}

export interface ImportCandidate {
  name: string;
  status: 'new' | 'same' | 'gone';
  checked: boolean;
}

/** 前回までの機種と比べて、増えた・減ったをつける */
export function diffWithCurrent(extracted: string[], current: string[], firstImport: boolean): ImportCandidate[] {
  const key = (s: string) => s.replace(/\s/g, '');
  const cur = new Set(current.map(key));
  const ext = new Set(extracted.map(key));
  const out: ImportCandidate[] = extracted.map((name) => ({
    name,
    status: !firstImport && !cur.has(key(name)) ? 'new' : 'same',
    checked: true,
  }));
  for (const name of current) {
    if (!ext.has(key(name))) out.push({ name, status: 'gone', checked: false });
  }
  // 新規を上に
  const order = { new: 0, same: 1, gone: 2 } as const;
  return out.sort((a, b) => order[a.status] - order[b.status]);
}
