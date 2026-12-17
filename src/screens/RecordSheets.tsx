import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, newId, getKV, profitOf, type PlayRecord } from '../db';
import { Sheet, SheetTitle, useToast, askConfirm } from '../ui';
import { shortDate, signed, tone, yen, parseIntLoose, todayStr } from '../format';
import { makeLookup, machineName, aimName, storeName, UNCLASSIFIED, type Lookup } from '../stats';
import { AimSheet } from '../sheets';
import { parseVoice, nameKey } from '../voice';
import { VoiceBar } from './RecordScreen';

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


/** record を渡すと修正、渡さないと新しい記録の追加（打ち忘れ用） */
export function EditRecordSheet({
  record,
  initial,
  onClose,
}: {
  record?: PlayRecord;
  /** 新しく追加するときの最初の値（カレンダーの日付、ノリ打ちの取り分など） */
  initial?: Partial<Pick<PlayRecord, 'date' | 'invest' | 'payout' | 'memo'>>;
  onClose: () => void;
}) {
  const isNew = !record;
  const toast = useToast();
  const lists = useLiveQuery(async () => {
    const [stores, machines] = await Promise.all([db.stores.orderBy('name').toArray(), db.machines.orderBy('name').toArray()]);
    return { stores, machines };
  }, []);
  const [f, setF] = useState({
    date: record?.date ?? initial?.date ?? todayStr(),
    storeId: record?.storeId ?? '',
    machineId: record?.machineId ?? '',
    aimId: record?.aimId ?? '',
    start: record?.startGame == null ? '' : String(record.startGame),
    invest: record ? String(record.invest) : initial?.invest != null ? String(initial.invest) : '',
    payout: record ? String(record.payout) : initial?.payout != null ? String(initial.payout) : '',
    ev: record?.ev == null ? '' : String(record.ev),
    memo: record?.memo ?? initial?.memo ?? '',
  });
  // 新しく追加するときは前回の店を最初から選んでおく
  useEffect(() => {
    if (!isNew) return;
    getKV<string>('lastStoreId').then((id) => id && setF((x) => (x.storeId ? x : { ...x, storeId: id })));
  }, [isNew]);
  const [aimSheet, setAimSheet] = useState(false);
  const [voice, setVoice] = useState<{ text: string; summary: string; prev: typeof f | null } | null>(null);

  // 話した内容を欄に入れる（保存はしない）。少しずつ話しても足していく
  const onVoice = (text: string) => {
    if (!lists) return;
    const r = parseVoice(text, { machines: lists.machines, stores: lists.stores, storeId: f.storeId || null });
    const next = { ...f };
    const parts: string[] = [];
    if (r.date) {
      next.date = r.date;
      parts.push(`日付 ${shortDate(r.date)}`);
    }
    if (r.storeId) {
      next.storeId = r.storeId;
      parts.push(`店 ${lists.stores.find((s) => s.id === r.storeId)?.name}`);
    }
    if (r.machineId && r.machineId !== f.machineId) {
      next.machineId = r.machineId;
      next.aimId = '';
      parts.push(`機種 ${lists.machines.find((m) => m.id === r.machineId)?.name}`);
    }
    // 機種を選んだあとに「ゾーン狙い」だけ話したときも拾う
    const m = lists.machines.find((x) => x.id === next.machineId);
    const aim =
      (r.aimId && m?.aims.find((a) => a.id === r.aimId)) ||
      m?.aims.find((a) => {
        const k = nameKey(a.name).replace(/(狙い|ねらい)$/, '');
        return k.length >= 2 && nameKey(text).includes(k);
      });
    if (aim) {
      next.aimId = aim.id;
      next.ev = String(aim.ev);
      parts.push(`狙い目 ${aim.name}（期待値 ${signed(aim.ev)}）`);
    }
    if (r.investSet != null) {
      next.invest = String(r.investSet);
      parts.push(`投資 ${r.investSet.toLocaleString()}`);
    } else if (r.investAdd != null) {
      const v = (parseIntLoose(f.invest) ?? 0) + r.investAdd;
      next.invest = String(v);
      parts.push(`投資 ${v.toLocaleString()}`);
    }
    if (r.payout != null) {
      next.payout = String(r.payout);
      parts.push(`回収 ${r.payout.toLocaleString()}`);
    }
    if (r.startGame != null) {
      next.start = String(r.startGame);
      parts.push(`開始 ${r.startGame.toLocaleString()}G`);
    }
    if (!parts.length) {
      setVoice({ text, summary: '読み取れませんでした。「北斗 投資1万5千 回収3万2千」のように話してください。', prev: null });
      return;
    }
    setVoice({ text, summary: parts.join(' ／ '), prev: f });
    setF(next);
  };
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
      <VoiceBar
        onText={onVoice}
        hint="例: 昨日 キング 北斗 ゾーン狙い 投資1万5千 回収3万2千"
        result={voice}
        onUndo={
          voice?.prev
            ? () => {
                setF(voice.prev!);
                setVoice(null);
                toast('元に戻しました');
              }
            : undefined
        }
      />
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
