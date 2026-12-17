import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, newId, getKV, profitOf, type PlayRecord } from '../db';
import { Icon, Sheet, SheetTitle, useToast, askConfirm } from '../ui';
import { shortDate, signed, tone, yen, parseIntLoose, todayStr } from '../format';
import { makeLookup, machineName, aimName, storeName, totals, UNCLASSIFIED, type Lookup } from '../stats';
import { AimSheet } from '../sheets';

export function RecordRow({ r, lk, onClick }: { r: PlayRecord; lk: Lookup; onClick: () => void }) {
  const p = profitOf(r);
  return (
    <button className="rec" onClick={onClick}>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row" style={{ gap: 6 }}>
          <span className="sub" style={{ fontSize: 12, fontWeight: 500 }}>
            {shortDate(r.date)}
          </span>
          {r.machineId && !r.aimId ? (
            <span className="tag" style={{ color: 'var(--warn)' }}>
              狙い目なし
            </span>
          ) : (
            <span className="tag ellipsis">{aimName(r, lk)}</span>
          )}
        </div>
        <div className="m ellipsis">{machineName(r, lk)}</div>
        {r.memo && <div className="sub ellipsis" style={{ fontSize: 11 }}>{r.memo}</div>}
      </div>
      <div>
        <div className={`a ${tone(p)}`}>{yen(p)}</div>
        <div className="e">期待値 {r.ev == null ? '—' : signed(r.ev)}</div>
      </div>
    </button>
  );
}

export default function HistoryScreen() {
  const data = useLiveQuery(async () => {
    const [records, machines, stores] = await Promise.all([db.records.toArray(), db.machines.toArray(), db.stores.toArray()]);
    records.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    return { records, lk: makeLookup(machines, stores) };
  }, []);
  const [onlyUnclassified, setOnly] = useState(false);
  const [limit, setLimit] = useState(200);
  const [edit, setEdit] = useState<PlayRecord | null>(null);
  const [adding, setAdding] = useState(false);
  if (!data) return <div className="screen" />;
  const { lk } = data;
  const noAim = data.records.filter((r) => !r.aimId);
  const records = onlyUnclassified ? noAim : data.records;

  const months = new Map<string, PlayRecord[]>();
  for (const r of records.slice(0, limit)) {
    const k = r.date.slice(0, 7);
    if (!months.has(k)) months.set(k, []);
    months.get(k)!.push(r);
  }
  // 月合計は表示件数に関係なく全件で
  const monthTotal = (k: string) => totals(records.filter((r) => r.date.startsWith(k)));

  return (
    <div className="screen">
      <div className="row between">
        <h1 className="h1">履歴</h1>
        <button className={`chip${onlyUnclassified ? ' on' : ''}`} onClick={() => setOnly((v) => !v)}>
          狙い目なし {noAim.length}件
        </button>
      </div>
      <button className="btn small" onClick={() => setAdding(true)}>
        <Icon name="plus" size={18} />
        &nbsp;記録を追加（打ち忘れ）
      </button>
      {onlyUnclassified && noAim.length > 0 && <div className="cap">タップして狙い目を選ぶと、登録した期待値が入ります。</div>}
      {records.length === 0 && <div className="empty">{onlyUnclassified ? '狙い目なしの記録はありません。' : 'まだ記録がありません。'}</div>}
      {[...months.entries()].map(([k, rs]) => {
        const t = monthTotal(k);
        const [y, m] = k.split('-');
        return (
          <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="month">
              <span>
                {y}年{Number(m)}月
              </span>
              <span className={tone(t.profit)} style={{ fontSize: 13 }}>
                {yen(t.profit)}（{t.count}件）
              </span>
            </div>
            {rs.map((r) => (
              <RecordRow key={r.id} r={r} lk={lk} onClick={() => setEdit(r)} />
            ))}
          </div>
        );
      })}
      {records.length > limit && (
        <button className="btn small" onClick={() => setLimit((l) => l + 200)}>
          さらに表示（残り{records.length - limit}件）
        </button>
      )}
      {edit && <EditRecordSheet record={edit} onClose={() => setEdit(null)} />}
      {adding && <EditRecordSheet onClose={() => setAdding(false)} />}
    </div>
  );
}

/** record を渡すと修正、渡さないと新しい記録の追加（打ち忘れ用） */
export function EditRecordSheet({ record, onClose }: { record?: PlayRecord; onClose: () => void }) {
  const isNew = !record;
  const toast = useToast();
  const lists = useLiveQuery(async () => {
    const [stores, machines] = await Promise.all([db.stores.orderBy('name').toArray(), db.machines.orderBy('name').toArray()]);
    return { stores, machines };
  }, []);
  const [f, setF] = useState({
    date: record?.date ?? todayStr(),
    storeId: record?.storeId ?? '',
    machineId: record?.machineId ?? '',
    aimId: record?.aimId ?? '',
    start: record?.startGame == null ? '' : String(record.startGame),
    invest: record ? String(record.invest) : '',
    payout: record ? String(record.payout) : '',
    ev: record?.ev == null ? '' : String(record.ev),
    memo: record?.memo ?? '',
  });
  // 新しく追加するときは前回の店を最初から選んでおく
  useEffect(() => {
    if (!isNew) return;
    getKV<string>('lastStoreId').then((id) => id && setF((x) => (x.storeId ? x : { ...x, storeId: id })));
  }, [isNew]);
  const [aimSheet, setAimSheet] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const machine = lists?.machines.find((m) => m.id === f.machineId);
  const invest = parseIntLoose(f.invest) ?? 0;
  const payout = parseIntLoose(f.payout) ?? 0;
  const p = payout - invest;
  const lk = lists ? makeLookup(lists.machines, lists.stores) : null;
  // 店を選んでいれば、その店の機種だけを並べる（今選んでいる機種は残す）
  const storeMachineIds = new Set(lists?.stores.find((s) => s.id === f.storeId)?.machineIds ?? []);
  const machineOptions = (lists?.machines ?? []).filter((m) => storeMachineIds.size === 0 || storeMachineIds.has(m.id) || m.id === f.machineId);

  const canSave = !isNew || f.invest !== '' || f.payout !== '';
  const save = async () => {
    if (!canSave) return;
    if (!record) {
      const rec: PlayRecord = {
        id: newId(),
        date: f.date,
        storeId: f.storeId || null,
        machineId: f.machineId || null,
        aimId: f.machineId && f.aimId ? f.aimId : null,
        startGame: parseIntLoose(f.start),
        invest,
        payout,
        ev: parseIntLoose(f.ev),
        memo: f.memo.trim(),
        createdAt: Date.now(),
        source: 'app',
      };
      await db.records.add(rec);
      toast(`追加しました ${yen(profitOf(rec))}（${shortDate(rec.date)}）`);
      onClose();
      return;
    }
    await db.records.update(record.id, {
      date: f.date,
      storeId: f.storeId || null,
      machineId: f.machineId || null,
      aimId: f.machineId && f.aimId ? f.aimId : null,
      startGame: parseIntLoose(f.start),
      invest,
      payout,
      ev: parseIntLoose(f.ev),
      memo: f.memo.trim(),
    });
    toast('修正しました');
    onClose();
  };
  const remove = async () => {
    if (!record) return;
    if (!(await askConfirm(`${shortDate(record.date)} ${lk ? machineName(record, lk) : ''} ${yen(profitOf(record))} の記録を削除します。元に戻せません。`, '削除する'))) return;
    await db.records.delete(record.id);
    toast('削除しました');
    onClose();
  };

  const numField = (k: 'start' | 'invest' | 'payout' | 'ev', label: string) => (
    <label style={{ flex: 1, minWidth: 0 }}>
      <div className="cap">{label}</div>
      <input className="field" inputMode={k === 'ev' ? 'text' : 'numeric'} value={f[k]} onChange={set(k)} style={{ fontWeight: 700, fontSize: 18, padding: '0 10px' }} />
    </label>
  );

  return (
    <Sheet onClose={onClose} tall>
      <SheetTitle title={isNew ? '記録を追加' : '記録を修正'} onClose={onClose} />
      <div className="list">
        <label className="item">
          <span className="s" style={{ width: 48 }}>日付</span>
          <input type="date" className="inline-input" value={f.date} onChange={set('date')} />
        </label>
        <label className="item">
          <span className="s" style={{ width: 48 }}>店</span>
          <select className="inline-input" value={f.storeId} onChange={set('storeId')}>
            <option value="">{UNCLASSIFIED}</option>
            {lists?.stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="item">
          <span className="s" style={{ width: 48 }}>機種</span>
          <select className="inline-input" value={f.machineId} onChange={(e) => setF((x) => ({ ...x, machineId: e.target.value, aimId: '' }))}>
            <option value="">{UNCLASSIFIED}</option>
            {machineOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {machine && (
        <>
          <div className="label" style={{ fontSize: 12 }}>
            狙い目（選ぶと期待値が入ります）
          </div>
          <div className="aims">
            {machine.aims.map((a) => {
              const on = f.aimId === a.id;
              return (
                <button
                  key={a.id}
                  className="aim"
                  style={{ height: 60, ...(on ? { background: 'var(--accent)', borderColor: 'var(--accent)' } : {}) }}
                  onClick={() => setF((x) => (on ? { ...x, aimId: '' } : { ...x, aimId: a.id, ev: String(a.ev) }))}
                >
                  <span className="n" style={{ fontSize: 15 }}>
                    {a.name}
                  </span>
                  <span className={`e ${on ? '' : tone(a.ev)}`} style={{ fontSize: 13 }}>
                    {signed(a.ev)}円
                  </span>
                </button>
              );
            })}
            <button className="aim add" style={{ height: 60 }} onClick={() => setAimSheet(true)}>
              <span className="n" style={{ fontSize: 15 }}>
                + 狙い目を追加
              </span>
            </button>
          </div>
        </>
      )}
      {aimSheet && machine && (
        <AimSheet
          machine={machine}
          onClose={() => setAimSheet(false)}
          onSaved={async (id) => {
            const m = await db.machines.get(machine.id);
            const a = m?.aims.find((x) => x.id === id);
            setF((x) => ({ ...x, aimId: id, ev: a ? String(a.ev) : x.ev }));
            setAimSheet(false);
          }}
        />
      )}
      <div className="row" style={{ gap: 8 }}>
        {numField('start', '開始G')}
        {numField('invest', '投資')}
        {numField('payout', '回収')}
      </div>
      <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
        <div className="card grow">
          <div className="cap">収支</div>
          <div className={`big ${tone(p)}`}>{yen(p)}</div>
        </div>
        {numField('ev', '期待値（空なら不明）')}
      </div>
      <textarea className="field" placeholder="メモ" value={f.memo} onChange={set('memo')} />
      <div className="row" style={{ gap: 8 }}>
        {record && (
          <button className="btn danger" style={{ width: 110 }} onClick={remove}>
            削除
          </button>
        )}
        <button className="btn primary grow" onClick={save} disabled={!canSave}>
          {isNew ? '追加する' : '保存する'}
        </button>
      </div>
      {isNew && !canSave && <div className="cap">投資か回収を入れると追加できます。狙い目と期待値はあとからでも入れられます。</div>}
      {lk && record && <div className="cap">今の内容: {storeName(record, lk)} / {machineName(record, lk)} / {aimName(record, lk)}</div>}
    </Sheet>
  );
}
