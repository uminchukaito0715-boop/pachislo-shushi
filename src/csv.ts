import Papa from 'papaparse';
import { db, newId, profitOf, findOrCreateMachine, findOrCreateStore, type PlayRecord } from './db';
import { parseIntLoose } from './format';
import { makeLookup, machineName, aimName, storeName, UNCLASSIFIED } from './stats';

const HEADER = ['種類', 'ID', '日付', '店', '機種', '狙い目', '開始G', '投資', '回収', '収支', '期待値', 'メモ', 'URL', '取込日時', '交換率', '貸し'] as const;
type Col = (typeof HEADER)[number];
type CsvRow = Partial<Record<Col, string>>;

const stripBom = (s: string) => s.replace(/^﻿/, '');

/** 全データを1つのCSVにする（Excelで開けるようBOM付き） */
export async function exportBackupCsv(): Promise<string> {
  const [stores, machines, records] = await Promise.all([db.stores.toArray(), db.machines.toArray(), db.records.toArray()]);
  const lk = makeLookup(machines, stores);
  const rows: CsvRow[] = [];
  for (const s of stores) {
    rows.push({ 種類: '店', ID: s.id, 店: s.name, URL: s.url, 取込日時: s.lastImportedAt ? new Date(s.lastImportedAt).toISOString() : '', 交換率: s.coinsPer1000 ? String(s.coinsPer1000) : '', 貸し: s.lendPer1000 ? String(s.lendPer1000) : '' });
    for (const mid of s.machineIds) {
      const m = lk.machines.get(mid);
      if (m) rows.push({ 種類: '店の機種', 店: s.name, 機種: m.name });
    }
  }
  for (const m of machines) {
    rows.push({ 種類: '機種', ID: m.id, 機種: m.name });
    for (const a of m.aims) rows.push({ 種類: '狙い目', ID: a.id, 機種: m.name, 狙い目: a.name, 期待値: String(a.ev) });
  }
  const sorted = [...records].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  for (const r of sorted) {
    const m = machineName(r, lk);
    const a = aimName(r, lk);
    const s = storeName(r, lk);
    rows.push({
      種類: '記録',
      ID: r.id,
      日付: r.date.replace(/-/g, '/'),
      店: s === UNCLASSIFIED ? '' : s,
      機種: m === UNCLASSIFIED ? '' : m,
      狙い目: a === UNCLASSIFIED ? '' : a,
      開始G: r.startGame == null ? '' : String(r.startGame),
      投資: String(r.invest),
      回収: String(r.payout),
      収支: String(profitOf(r)),
      期待値: r.ev == null ? '' : String(r.ev),
      メモ: r.memo,
    });
  }
  return '﻿' + Papa.unparse({ fields: [...HEADER], data: rows.map((r) => HEADER.map((h) => r[h] ?? '')) });
}

export interface ImportResult {
  records: number;
  skipped: number;
  stores: number;
  machines: number;
}

/** 自分のCSVを読み込む。今のデータに足す（同じIDの記録は飛ばす） */
export async function importBackupCsv(text: string): Promise<ImportResult> {
  const parsed = Papa.parse<CsvRow>(stripBom(text), { header: true, skipEmptyLines: true });
  if (!parsed.meta.fields?.includes('種類')) throw new Error('このアプリで書き出したCSVではないようです（「種類」の列がありません）');
  const res: ImportResult = { records: 0, skipped: 0, stores: 0, machines: 0 };
  const beforeStores = await db.stores.count();
  const beforeMachines = await db.machines.count();

  await db.transaction('rw', db.stores, db.machines, db.records, async () => {
    const aimId = async (machine: string, aim: string, ev?: number | null) => {
      const m = await findOrCreateMachine(machine);
      let a = m.aims.find((x) => x.name === aim);
      if (!a) {
        a = { id: newId(), name: aim, ev: ev ?? 0 };
        await db.machines.update(m.id, { aims: [...m.aims, a] });
      }
      return { machineId: m.id, aimId: a.id };
    };

    for (const row of parsed.data) {
      const kind = row.種類?.trim();
      if (kind === '店' && row.店) {
        const s = await findOrCreateStore(row.店);
        const patch: Partial<typeof s> = {};
        if (row.URL && !s.url) patch.url = row.URL;
        if (row.取込日時 && !s.lastImportedAt) patch.lastImportedAt = Date.parse(row.取込日時) || null;
        const rate = parseIntLoose(row.交換率);
        if (rate && !s.coinsPer1000) patch.coinsPer1000 = rate;
        const lend = parseIntLoose(row.貸し);
        if (lend && !s.lendPer1000) patch.lendPer1000 = lend;
        if (Object.keys(patch).length) await db.stores.update(s.id, patch);
      } else if (kind === '店の機種' && row.店 && row.機種) {
        const s = await findOrCreateStore(row.店);
        const m = await findOrCreateMachine(row.機種);
        const cur = (await db.stores.get(s.id))!;
        if (!cur.machineIds.includes(m.id)) await db.stores.update(s.id, { machineIds: [...cur.machineIds, m.id] });
      } else if (kind === '機種' && row.機種) {
        await findOrCreateMachine(row.機種);
      } else if (kind === '狙い目' && row.機種 && row.狙い目) {
        await aimId(row.機種, row.狙い目, parseIntLoose(row.期待値));
      } else if (kind === '記録') {
        if (row.ID && (await db.records.get(row.ID))) {
          res.skipped++;
          continue;
        }
        const ids = row.機種 && row.狙い目
          ? await aimId(row.機種, row.狙い目)
          : { machineId: row.機種 ? (await findOrCreateMachine(row.機種)).id : null, aimId: null };
        const storeId = row.店 ? (await findOrCreateStore(row.店)).id : null;
        const invest = parseIntLoose(row.投資) ?? 0;
        let payout = parseIntLoose(row.回収);
        if (payout == null) payout = invest + (parseIntLoose(row.収支) ?? 0);
        const rec: PlayRecord = {
          id: row.ID || newId(),
          date: normalizeDate(row.日付 ?? ''),
          storeId,
          machineId: ids.machineId,
          aimId: ids.aimId,
          startGame: parseIntLoose(row.開始G),
          invest,
          payout,
          ev: parseIntLoose(row.期待値),
          memo: row.メモ ?? '',
          createdAt: Date.now() + res.records,
          source: 'csv',
        };
        await db.records.add(rec);
        res.records++;
      }
    }
  });
  res.stores = (await db.stores.count()) - beforeStores;
  res.machines = (await db.machines.count()) - beforeMachines;
  return res;
}

/** "2026/12/12" や "2026-1-2" -> "2026-12-12" */
export function normalizeDate(s: string): string {
  const m = s.trim().match(/^(\d{4})[/\-.年](\d{1,2})[/\-.月](\d{1,2})/);
  if (!m) throw new Error(`日付が読めません: 「${s}」`);
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

// ---------------- pRecord ----------------

export interface PRecordPreview {
  rows: PlayRecord[];
  /** rows と同じ順の、CSVに書いてあった店舗名・機種名（空なら未分類） */
  names: { store: string; machine: string }[];
  duplicates: number;
  errors: string[];
  from: string | null;
  to: string | null;
  invest: number;
  payout: number;
}

export const PRECORD_HEADER = ['日付', '店舗コード', '店舗', 'メーカー', '機種コード', '機種', '種別', '台番号', '投資額', '回収額', '収支', 'メモ', '稼働時間', '時給'] as const;
/** pRecordと同じく、文字の列だけ "" で囲む */
const PRECORD_QUOTES = [false, true, true, true, true, true, true, true, false, false, false, true, false, false];

/** 記録だけを pRecord の「収支詳細」CSVと同じ形で書き出す（新しい日付が上） */
export async function exportPRecordCsv(): Promise<string> {
  const [stores, machines, records] = await Promise.all([db.stores.toArray(), db.machines.toArray(), db.records.toArray()]);
  const lk = makeLookup(machines, stores);
  const sorted = [...records].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const data = sorted.map((r) => {
    const s = storeName(r, lk);
    const m = machineName(r, lk);
    return [
      r.date.replace(/-/g, '/'),
      '',
      s === UNCLASSIFIED ? '' : s,
      '',
      '',
      m === UNCLASSIFIED ? '' : m,
      m === UNCLASSIFIED ? '' : 'スロット',
      '',
      r.invest,
      r.payout,
      profitOf(r),
      r.memo,
      '0.0',
      '0.0',
    ];
  });
  const body = Papa.unparse(data, { quotes: PRECORD_QUOTES, newline: '\n' });
  return PRECORD_HEADER.join(',') + (body ? '\n' + body : '');
}

const precordKey = (r: Pick<PlayRecord, 'date' | 'invest' | 'payout' | 'memo'>) => `${r.date}|${r.invest}|${r.payout}|${r.memo}`;

/** pRecord形式のCSV（UTF-8）を読んで、取り込み前の確認用データを作る。店舗・機種の列に名前があれば使う */
export async function previewPRecord(text: string): Promise<PRecordPreview> {
  const parsed = Papa.parse<Record<string, string>>(stripBom(text), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() });
  const need = ['日付', '投資額', '回収額'];
  const miss = need.filter((n) => !parsed.meta.fields?.includes(n));
  if (miss.length) throw new Error(`pRecordの収支詳細CSVではないようです（${miss.join('・')}の列がありません）`);

  // 同じ日付・金額・メモの記録があれば同じとみなす（店・機種は、CSV側に書いてあるときだけ比べる）
  const [stores, machines, all] = await Promise.all([db.stores.toArray(), db.machines.toArray(), db.records.toArray()]);
  const lk = makeLookup(machines, stores);
  const existing = new Map<string, { store: string; machine: string; used: boolean }[]>();
  for (const r of all) {
    const k = precordKey(r);
    const s = storeName(r, lk);
    const m = machineName(r, lk);
    const list = existing.get(k) ?? [];
    list.push({ store: s === UNCLASSIFIED ? '' : s, machine: m === UNCLASSIFIED ? '' : m, used: false });
    existing.set(k, list);
  }

  const out: PRecordPreview = { rows: [], names: [], duplicates: 0, errors: [], from: null, to: null, invest: 0, payout: 0 };
  const now = Date.now();
  parsed.data.forEach((row, i) => {
    try {
      const date = normalizeDate(row['日付'] ?? '');
      const invest = parseIntLoose(row['投資額']) ?? 0;
      let payout = parseIntLoose(row['回収額']);
      const profit = parseIntLoose(row['収支']);
      if (payout == null) payout = invest + (profit ?? 0);
      const store = (row['店舗'] ?? '').trim();
      const machine = (row['機種'] ?? '').trim();
      const rec: PlayRecord = {
        id: newId(),
        date,
        storeId: null,
        machineId: null,
        aimId: null,
        startGame: null,
        invest,
        payout,
        ev: null,
        memo: (row['メモ'] ?? '').trim(),
        createdAt: now + i,
        source: 'precord',
      };
      const same = existing.get(precordKey(rec))?.find((e) => !e.used && (!store || e.store === store) && (!machine || e.machine === machine));
      if (same) {
        same.used = true;
        out.duplicates++;
        return;
      }
      out.rows.push(rec);
      out.names.push({ store, machine });
      out.invest += invest;
      out.payout += payout;
      if (!out.from || date < out.from) out.from = date;
      if (!out.to || date > out.to) out.to = date;
    } catch (e) {
      out.errors.push(`${i + 2}行目: ${(e as Error).message}`);
    }
  });
  return out;
}

export async function commitPRecord(p: PRecordPreview) {
  await db.transaction('rw', db.stores, db.machines, db.records, async () => {
    const rows: PlayRecord[] = [];
    for (let i = 0; i < p.rows.length; i++) {
      const { store, machine } = p.names[i] ?? { store: '', machine: '' };
      const storeId = store ? (await findOrCreateStore(store)).id : null;
      let machineId: string | null = null;
      if (machine) {
        const m = await findOrCreateMachine(machine);
        machineId = m.id;
        if (storeId) {
          const cur = (await db.stores.get(storeId))!;
          if (!cur.machineIds.includes(m.id)) await db.stores.update(storeId, { machineIds: [...cur.machineIds, m.id] });
        }
      }
      rows.push({ ...p.rows[i], storeId, machineId });
    }
    await db.records.bulkAdd(rows);
  });
  return p.rows.length;
}

export function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
