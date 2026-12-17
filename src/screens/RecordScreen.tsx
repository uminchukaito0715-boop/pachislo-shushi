import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, newId, getKV, setKV, profitOf, coinRate, coinsToYen, type PlayRecord } from '../db';
import { Icon, Keypad, applyKey, useToast, askConfirm, type KeyName } from '../ui';
import { num, shortDate, signed, todayStr, tone, yen } from '../format';
import { StorePickerSheet, MachinePickerSheet } from '../sheets';
import { totals } from '../stats';
import { parseVoice, hasAny } from '../voice';

/** 稼働中の記録。アプリを閉じても残るよう端末に保存する */
interface Active {
  date: string;
  storeId: string | null;
  machineId: string;
  startGame: string;
  invest: number;
  payout: string;
  memo: string;
  startedAt: number;
  /** 音声で狙い目まで言ったとき */
  aimId?: string | null;
  /** 回収をメダルの枚数で入れているとき */
  payoutUnit?: 'yen' | 'coin';
  payoutCoins?: string;
}

/** 音声でまとめて言った1件（保存前の確認用） */
interface VoiceDraft {
  date: string;
  storeId: string | null;
  machineId: string | null;
  aimId: string | null;
  invest: number;
  payout: number;
  startGame: number | null;
}

type Target = null | 'invest' | 'payout' | 'start';
type SheetKind = null | 'store' | 'machine' | 'memo';

/** 前回の機種 → この店でよく打つ機種 の順に並べたID */
export function useRankedMachines(storeId: string | null, lastMachineId: string | null) {
  return (
    useLiveQuery(async () => {
      const rs = storeId ? await db.records.where('storeId').equals(storeId).toArray() : await db.records.toArray();
      const c = new Map<string, number>();
      for (const r of rs) if (r.machineId) c.set(r.machineId, (c.get(r.machineId) ?? 0) + 1);
      const store = storeId ? await db.stores.get(storeId) : null;
      let ids = [...c.keys()].sort((a, b) => c.get(b)! - c.get(a)!);
      if (store) {
        const inStore = new Set(store.machineIds);
        ids = ids.filter((id) => inStore.has(id));
      }
      if (lastMachineId && (!store || store.machineIds.includes(lastMachineId))) ids = [lastMachineId, ...ids.filter((x) => x !== lastMachineId)];
      return ids;
    }, [storeId, lastMachineId]) ?? []
  );
}

/** 今月と今日の収支。タップで集計へ */
export function MonthBar({ onClick }: { onClick?: () => void }) {
  const t = useLiveQuery(async () => {
    const today = todayStr();
    const rs = await db.records.where('date').between(`${today.slice(0, 7)}-01`, `${today.slice(0, 7)}-31`, true, true).toArray();
    return { month: totals(rs), today: totals(rs.filter((r) => r.date === today)) };
  }, []);
  if (!t) return <div style={{ height: 52 }} />;
  return (
    <button className="card row monthbar" onClick={onClick}>
      <div className="grow" style={{ textAlign: 'left' }}>
        <div className="cap" style={{ fontWeight: 500 }}>
          今月の収支 ・ {t.month.count}回
        </div>
        <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
          <span className={`big ${tone(t.month.profit)}`}>{yen(t.month.profit)}</span>
          <span className="sub" style={{ fontSize: 12 }}>期待値 {signed(t.month.ev)}</span>
        </div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div className="cap" style={{ fontWeight: 500 }}>
          今日
        </div>
        <div className={tone(t.today.profit)} style={{ fontSize: 17, fontWeight: 700 }}>
          {t.today.count ? yen(t.today.profit) : '—'}
        </div>
      </div>
      <Icon name="right" size={16} color="var(--text-sub)" />
    </button>
  );
}

export default function RecordScreen({ onOpenStats }: { onOpenStats: () => void }) {
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [active, setActiveState] = useState<Active | null>(null);
  const [date, setDate] = useState(todayStr());
  const [storeId, setStoreId] = useState<string | null>(null);
  const [lastMachineId, setLastMachineId] = useState<string | null>(null);
  const [target, setTarget] = useState<Target>(null);
  const [showStart, setShowStart] = useState(false);
  const [sheet, setSheet] = useState<SheetKind>(null);

  useEffect(() => {
    (async () => {
      const [s, m, a] = await Promise.all([getKV<string>('lastStoreId'), getKV<string>('lastMachineId'), getKV<Active | null>('active')]);
      if (s && (await db.stores.get(s))) setStoreId(s);
      if (m && (await db.machines.get(m))) setLastMachineId(m);
      if (a) {
        setActiveState(a);
        setShowStart(a.startGame !== '');
      }
      setReady(true);
    })();
  }, []);

  const setActive = (a: Active | null) => {
    setActiveState(a);
    setKV('active', a);
  };
  const patch = (p: Partial<Active>) => active && setActive({ ...active, ...p });

  const store = useLiveQuery(() => {
    const id = active ? active.storeId : storeId;
    return id ? db.stores.get(id) : undefined;
  }, [active?.storeId, storeId]);
  const machine = useLiveQuery(() => (active ? db.machines.get(active.machineId) : undefined), [active?.machineId]);
  const ranked = useRankedMachines(storeId, lastMachineId);
  const chipMachines = useLiveQuery(async () => {
    const ids = ranked.slice(0, 8);
    const ms = await db.machines.bulkGet(ids);
    return ms.filter((m) => !!m);
  }, [ranked]);

  const pickStore = async (id: string) => {
    setSheet(null);
    if (active) patch({ storeId: id });
    else setStoreId(id);
    await setKV('lastStoreId', id);
  };

  const pickMachine = (id: string) => {
    setSheet(null);
    if (active) {
      patch({ machineId: id });
      return;
    }
    setActive({ date, storeId, machineId: id, startGame: '', invest: 0, payout: '', memo: '', startedAt: Date.now() });
    setTarget(null);
    setShowStart(false);
  };

  const addInvest = (d: number) => active && patch({ invest: Math.max(0, active.invest + d) });

  const onKey = (k: KeyName) => {
    if (!active || !target) return;
    if (target === 'invest') {
      // 投資は千円単位で打つ（「15」で15,000円）
      const cur = active.invest ? String(Math.floor(active.invest / 1000)) : '';
      const next = applyKey(cur, k, 4);
      patch({ invest: (Number(next) || 0) * 1000 });
    } else if (target === 'payout') {
      if (active.payoutUnit === 'coin') {
        const coins = applyKey(active.payoutCoins ?? '', k, 6);
        patch({ payoutCoins: coins, payout: coins === '' ? '' : String(coinsToYen(Number(coins), coinRate(store))) });
      } else {
        patch({ payout: applyKey(active.payout, k, 8) });
      }
    } else {
      patch({ startGame: applyKey(active.startGame, k, 5) });
    }
  };

  const finish = async (a: Active | null = active) => {
    if (!a) return;
    const active = { ...a };
    const m = await db.machines.get(active.machineId);
    const aim = active.aimId ? m?.aims.find((x) => x.id === active.aimId) : undefined;
    // 枚数で入れたときは、保存する時点の店の交換率で円にする
    if (active.payoutUnit === 'coin' && active.payoutCoins) {
      const s = active.storeId ? await db.stores.get(active.storeId) : undefined;
      active.payout = String(coinsToYen(Number(active.payoutCoins), coinRate(s)));
    }
    const rec: PlayRecord = {
      id: newId(),
      date: active.date,
      storeId: active.storeId,
      machineId: active.machineId,
      aimId: aim?.id ?? null,
      startGame: active.startGame === '' ? null : Number(active.startGame),
      invest: active.invest,
      payout: Number(active.payout) || 0,
      ev: aim ? aim.ev : null,
      memo: active.memo.trim(),
      createdAt: Date.now(),
      source: 'app',
    };
    await db.records.add(rec);
    await Promise.all([setKV('lastStoreId', active.storeId), setKV('lastMachineId', active.machineId)]);
    setLastMachineId(active.machineId);
    if (active.storeId) setStoreId(active.storeId);
    setActive(null);
    setTarget(null);
    // 打ち忘れを過去の日付で入れたあと、次の記録まで過去の日付にならないよう今日に戻す
    setDate(todayStr());
    toast(`保存しました ${yen(profitOf(rec))}${rec.date === todayStr() ? '' : `（${shortDate(rec.date)}）`}`);
  };

  const discard = async () => {
    if (!(await askConfirm('この稼働を記録せずに消します。よろしいですか？', '消す'))) return;
    setActive(null);
    setTarget(null);
  };

  // ---------- 音声入力 ----------
  const voiceData = useLiveQuery(async () => {
    const [machines, stores, recs] = await Promise.all([db.machines.toArray(), db.stores.toArray(), db.records.toArray()]);
    const counts = new Map<string, number>();
    for (const r of recs) if (r.machineId) counts.set(r.machineId, (counts.get(r.machineId) ?? 0) + 1);
    return { machines, stores, counts };
  }, []);
  const [draft, setDraft] = useState<VoiceDraft | null>(null);
  const [lastVoice, setLastVoice] = useState<{ text: string; summary: string; prev: Active | null } | null>(null);

  const onVoice = async (text: string) => {
    if (!voiceData) return;
    const ctxStore = active ? active.storeId : storeId;
    const r = parseVoice(text, { machines: voiceData.machines, stores: voiceData.stores, storeId: ctxStore, machineCounts: voiceData.counts });
    const mName = (id?: string | null) => voiceData.machines.find((m) => m.id === id)?.name ?? '';
    const aimName = (mid?: string | null, aid?: string | null) => voiceData.machines.find((m) => m.id === mid)?.aims.find((a) => a.id === aid)?.name;
    if (!hasAny(r)) {
      setLastVoice({ text, summary: '読み取れませんでした。「千円」「回収2万3千」「北斗」のように話してください。', prev: null });
      return;
    }

    if (active) {
      const next: Active = { ...active };
      const parts: string[] = [];
      if (r.machineId && r.machineId !== active.machineId) {
        next.machineId = r.machineId;
        next.aimId = null;
        parts.push(`機種 ${mName(r.machineId)}`);
      }
      if (r.aimId) {
        next.aimId = r.aimId;
        parts.push(`狙い目 ${aimName(next.machineId, r.aimId)}`);
      }
      if (r.storeId) {
        next.storeId = r.storeId;
        parts.push(`店 ${voiceData.stores.find((s) => s.id === r.storeId)?.name}`);
      }
      if (r.date) {
        next.date = r.date;
        parts.push(`日付 ${shortDate(r.date)}`);
      }
      if (r.investSet != null) {
        next.invest = r.investSet;
        parts.push(`投資 ${num(r.investSet)}`);
      } else if (r.investAdd != null) {
        next.invest = active.invest + r.investAdd;
        parts.push(`投資 +${num(r.investAdd)} → ${num(next.invest)}`);
      }
      if (r.payout != null) {
        next.payout = String(r.payout);
        parts.push(`回収 ${num(r.payout)}`);
      }
      if (r.startGame != null) {
        next.startGame = String(r.startGame);
        setShowStart(true);
        parts.push(`開始 ${num(r.startGame)}G`);
      }
      setActive(next);
      if (r.finish) {
        setLastVoice(null);
        await finish(next);
        return;
      }
      setLastVoice({ text, summary: parts.join(' ／ ') || '変更なし', prev: active });
      return;
    }

    // 稼働していないとき
    if (r.storeId) setStoreId(r.storeId);
    const invest = r.investSet ?? r.investAdd ?? 0;
    // 回収まで言った・「保存」と言った → まとめて1件として確認
    if (r.payout != null || r.finish) {
      setDraft({
        date: r.date ?? date,
        storeId: r.storeId ?? storeId,
        machineId: r.machineId ?? null,
        aimId: r.aimId ?? null,
        invest,
        payout: r.payout ?? 0,
        startGame: r.startGame ?? null,
      });
      setLastVoice(null);
      return;
    }
    if (r.machineId) {
      setActive({
        date: r.date ?? date,
        storeId: r.storeId ?? storeId,
        machineId: r.machineId,
        aimId: r.aimId ?? null,
        startGame: r.startGame != null ? String(r.startGame) : '',
        invest,
        payout: '',
        memo: '',
        startedAt: Date.now(),
      });
      setShowStart(r.startGame != null);
      setTarget(null);
      setLastVoice({ text, summary: `${mName(r.machineId)} で打ち始めました${invest ? ` ／ 投資 ${num(invest)}` : ''}`, prev: null });
      return;
    }
    setLastVoice({ text, summary: '機種がわかりませんでした。機種名も一緒に話してください（例:「北斗 千円」）。', prev: null });
  };

  const saveDraft = async () => {
    if (!draft) return;
    const m = draft.machineId ? await db.machines.get(draft.machineId) : undefined;
    const aim = draft.aimId ? m?.aims.find((a) => a.id === draft.aimId) : undefined;
    const rec: PlayRecord = {
      id: newId(),
      date: draft.date,
      storeId: draft.storeId,
      machineId: draft.machineId,
      aimId: aim?.id ?? null,
      startGame: draft.startGame,
      invest: draft.invest,
      payout: draft.payout,
      ev: aim ? aim.ev : null,
      memo: '',
      createdAt: Date.now(),
      source: 'app',
    };
    await db.records.add(rec);
    if (draft.storeId) await setKV('lastStoreId', draft.storeId);
    if (draft.machineId) {
      await setKV('lastMachineId', draft.machineId);
      setLastMachineId(draft.machineId);
    }
    setDraft(null);
    setDate(todayStr());
    toast(`保存しました ${yen(profitOf(rec))}（${shortDate(rec.date)}）`);
  };

  const undoVoice = () => {
    if (!lastVoice?.prev) return;
    setActive(lastVoice.prev);
    setLastVoice(null);
    toast('元に戻しました');
  };

  const voiceBar = (
    <VoiceBar
      onText={onVoice}
      hint={active ? '例: 千円 ／ 回収2万3千 ／ 終わり' : '例: 北斗 ／ 昨日 北斗 投資1万5千 回収3万2千'}
      result={lastVoice}
      onUndo={lastVoice?.prev ? undoVoice : undefined}
    />
  );
  const draftCard = draft && voiceData && (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8, border: '2px solid var(--accent)' }}>
      <div className="label">話した内容で1件記録しますか？</div>
      <div style={{ fontSize: 15, lineHeight: 1.7 }}>
        {shortDate(draft.date)} ／ {voiceData.stores.find((s) => s.id === draft.storeId)?.name ?? '店なし'}
        <br />
        <b>{voiceData.machines.find((m) => m.id === draft.machineId)?.name ?? '機種なし（未分類）'}</b>
        {draft.aimId && ` ／ ${voiceData.machines.find((m) => m.id === draft.machineId)?.aims.find((a) => a.id === draft.aimId)?.name}`}
        <br />
        投資 {num(draft.invest)} ／ 回収 {num(draft.payout)} ／{' '}
        <b className={tone(draft.payout - draft.invest)}>{yen(draft.payout - draft.invest)}</b>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn small" style={{ width: 96 }} onClick={() => setDraft(null)}>
          やめる
        </button>
        <button className="btn small primary grow" onClick={saveDraft}>
          この内容で保存
        </button>
      </div>
      <div className="cap">違うところは、保存したあと集計のカレンダーから直せます。</div>
    </div>
  );

  const sheets = (
    <>
      {sheet === 'store' && <StorePickerSheet currentId={active ? active.storeId : storeId} onPick={pickStore} onClose={() => setSheet(null)} />}
      {sheet === 'machine' && (
        <MachinePickerSheet
          storeId={active ? active.storeId : storeId}
          currentId={active?.machineId ?? null}
          ranked={ranked}
          onPick={pickMachine}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'memo' && active && (
        <MemoSheet
          value={active.memo}
          onDone={(v) => {
            patch({ memo: v });
            setSheet(null);
          }}
        />
      )}
    </>
  );

  if (!ready) return <div className="screen" />;

  const curDate = active ? active.date : date;
  const header = (
    <div className="row">
      <button className="pill grow" onClick={() => setSheet('store')}>
        <Icon name="store" size={18} color="var(--accent)" />
        <span className="grow ellipsis" style={{ textAlign: 'left' }}>
          {store?.name ?? '店を選ぶ'}
        </span>
        <Icon name="down" size={16} color="var(--text-sub)" />
      </button>
      <label className="pill" style={{ position: 'relative', fontWeight: 500 }}>
        {curDate === todayStr() ? shortDate(curDate) : <span className="accent">{shortDate(curDate)}</span>}
        <input
          type="date"
          value={curDate}
          onChange={(e) => e.target.value && (active ? patch({ date: e.target.value }) : setDate(e.target.value))}
          style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%' }}
          aria-label="日付"
        />
      </label>
    </div>
  );

  // ---------- 機種を選んで打ち始める ----------
  if (!active) {
    return (
      <div className="screen">
        <MonthBar onClick={onOpenStats} />
        {header}
        {voiceBar}
        {draftCard}
        <div className="label">機種を選んで打ち始める</div>
        {(chipMachines?.length ?? 0) > 0 ? (
          <div className="machines">
            {chipMachines!.map((m, i) => (
              <button key={m.id} className="mbtn" onClick={() => pickMachine(m.id)}>
                <span className="ellipsis2">{m.name}</span>
                {i === 0 && m.id === lastMachineId && <span className="tag">前回</span>}
              </button>
            ))}
          </div>
        ) : (
          <div className="cap">よく打つ機種がここに大きく並びます。まずは下から探してください。</div>
        )}
        <button className="field row" style={{ textAlign: 'left' }} onClick={() => setSheet('machine')}>
          <Icon name="search" size={18} color="var(--text-sub)" />
          <span className="sub" style={{ fontSize: 15 }}>
            ほかの機種を探す（例: 北斗）
          </span>
        </button>
        <div className="cap">狙い目と期待値は、あとで集計のカレンダーから入れられます。</div>
        {sheets}
      </div>
    );
  }

  // ---------- 稼働中 ----------
  const payoutN = Number(active.payout) || 0;
  const profit = payoutN - active.invest;
  const started = new Date(active.startedAt);
  const card = (t: Exclude<Target, null>, label: string, value: string, sub?: string) => (
    <button className={`icard${target === t ? ' on' : ''}`} onClick={() => setTarget(target === t ? null : t)}>
      <div className="l">{label}</div>
      <div className="v">{value}</div>
      {sub && <div className="cap" style={{ fontSize: 10 }}>{sub}</div>}
    </button>
  );

  return (
    <div className="screen" style={{ gap: 10 }}>
      <MonthBar onClick={onOpenStats} />
      {header}
      {voiceBar}
      <div className="card row" style={{ gap: 10 }}>
        <span className="badge plus" style={{ fontSize: 12 }}>
          稼働中
        </span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis" style={{ fontSize: 16, fontWeight: 700 }}>
            {machine?.name ?? '…'}
          </div>
          <div className="cap">
            {started.getHours()}:{String(started.getMinutes()).padStart(2, '0')} から
          </div>
        </div>
        <button className="accent" style={{ fontWeight: 700, fontSize: 14, padding: 8 }} onClick={() => setSheet('machine')}>
          変更
        </button>
      </div>

      <div className="inputs" style={{ gridTemplateColumns: '1fr 1fr' }}>
        {card('invest', '投資', `${num(active.invest)}`, target === 'invest' ? '千円単位で入力' : undefined)}
        {card(
          'payout',
          active.payoutUnit === 'coin' ? '回収（枚数）' : '回収',
          active.payout === '' ? '—' : num(payoutN),
          active.payoutUnit === 'coin' && active.payoutCoins ? `${num(Number(active.payoutCoins))}枚 ÷ ${coinRate(store)}枚/千円` : undefined,
        )}
      </div>
      {target === 'payout' && (
        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
          <span className="cap">回収の入れ方</span>
          {(['yen', 'coin'] as const).map((u) => (
            <button
              key={u}
              className={`chip${(active.payoutUnit ?? 'yen') === u ? ' on' : ''}`}
              onClick={() => (active.payoutUnit ?? 'yen') !== u && patch({ payoutUnit: u, payoutCoins: '', payout: '' })}
            >
              {u === 'yen' ? '円' : `枚（${coinRate(store)}枚=千円）`}
            </button>
          ))}
        </div>
      )}
      <div className="card calc">
        <div>
          <div className="cap" style={{ fontWeight: 500 }}>
            収支
          </div>
          <div className={`v ${tone(profit)}`}>{yen(profit)}</div>
        </div>
        <div className="row" style={{ gap: 4 }}>
          {showStart ? (
            <button className={`chip${target === 'start' ? ' on' : ''}`} onClick={() => setTarget(target === 'start' ? null : 'start')}>
              開始 {active.startGame === '' ? '—' : num(Number(active.startGame))}G
            </button>
          ) : (
            <button
              className="chip"
              onClick={() => {
                setShowStart(true);
                setTarget('start');
              }}
            >
              + 開始G
            </button>
          )}
          <button className="chip" onClick={() => setSheet('memo')} style={{ maxWidth: 120 }}>
            <span className="ellipsis">{active.memo || '+ メモ'}</span>
          </button>
        </div>
      </div>

      <div className="spacer" />

      {target === null || target === 'invest' ? (
        <div className="investbtns">
          <button className="big1" onClick={() => addInvest(1000)}>
            +1,000
          </button>
          <button onClick={() => addInvest(5000)}>+5,000</button>
          <button className="m" onClick={() => addInvest(-1000)}>
            −1,000
          </button>
        </div>
      ) : null}
      {target !== null && (
        <>
          <Keypad onKey={onKey} />
          {target === 'payout' ? (
            <div className="row" style={{ gap: 8 }}>
              <button className="btn small" style={{ width: 96 }} onClick={() => setTarget(null)}>
                閉じる
              </button>
              <button className="btn primary grow" onClick={() => finish()}>
                {active.payout === '' ? '回収なしで終了・保存' : '終了して保存'}
              </button>
            </div>
          ) : (
            <button className="btn small" onClick={() => setTarget(null)}>
              入力を閉じる
            </button>
          )}
        </>
      )}
      {target === null && (
        <>
          <button className="btn primary" onClick={() => finish()}>
            {active.payout === '' ? '回収なしで終了・保存' : '終了して保存'}
          </button>
          <button className="link" style={{ alignSelf: 'center', color: 'var(--text-sub)', fontWeight: 500, fontSize: 13 }} onClick={discard}>
            記録せずにやめる
          </button>
        </>
      )}
      {sheets}
    </div>
  );
}

/**
 * 音声入力の欄。iPhone ではキーボードのマイクで話すと文字が入るので、
 * 改行（完了）で読み取って反映する。
 */
export function VoiceBar({
  onText,
  hint,
  result,
  onUndo,
}: {
  onText: (t: string) => void;
  hint: string;
  result: { text: string; summary: string } | null;
  onUndo?: () => void;
}) {
  const [v, setV] = useState('');
  const submit = () => {
    const t = v.trim();
    if (!t) return;
    onText(t);
    setV('');
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <form
        className="voicebar"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
          (document.activeElement as HTMLElement | null)?.blur();
        }}
      >
        <Icon name="mic" size={20} color="var(--accent)" />
        <input
          className="grow"
          value={v}
          onChange={(e) => setV(e.target.value)}
          placeholder="話して入力（キーボードのマイク）"
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="off"
          aria-label="話して入力"
        />
        {v.trim() && (
          <button type="submit" className="link" style={{ padding: '0 4px' }}>
            反映
          </button>
        )}
      </form>
      {result ? (
        <div className="cap row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <span className="grow">
            「{result.text}」→ <b style={{ color: 'var(--text)' }}>{result.summary}</b>
          </span>
          {onUndo && (
            <button className="accent" style={{ fontWeight: 700, whiteSpace: 'nowrap' }} onClick={onUndo}>
              元に戻す
            </button>
          )}
        </div>
      ) : (
        <div className="cap">{hint}</div>
      )}
    </div>
  );
}

function MemoSheet({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <div className="backdrop" onClick={() => onDone(v)}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="row between">
          <div style={{ fontSize: 18, fontWeight: 700 }}>メモ</div>
          <button className="link" onClick={() => onDone(v)}>
            完了
          </button>
        </div>
        <textarea className="field" autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="例: 天井到達、AT 1回" />
      </div>
    </div>
  );
}
