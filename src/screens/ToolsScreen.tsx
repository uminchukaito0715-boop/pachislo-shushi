import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getKV, setKV, coinRate, lendRate, rateLabel, coinsToYen, DEFAULT_COINS_PER_1000 } from '../db';
import { Icon, useToast, askConfirm } from '../ui';
import { num, parseIntLoose, tone, yen } from '../format';
import { settle } from '../tools';
import { EditRecordSheet } from './RecordSheets';

interface NoriRow {
  name: string;
  invest: string;
  payout: string;
}
const FRESH: NoriRow[] = [
  { name: '自分', invest: '', payout: '' },
  { name: '', invest: '', payout: '' },
];

export default function ToolsScreen() {
  return (
    <div className="screen">
      <h1 className="h1">道具</h1>
      <Nori />
      <Exchange />
    </div>
  );
}

// ---------------- ノリ打ち精算 ----------------
function Nori() {
  const [rows, setRows] = useState<NoriRow[] | null>(null);
  const [recording, setRecording] = useState(false);
  // 途中でアプリを閉じても消えないよう端末に残す
  useEffect(() => {
    getKV<NoriRow[]>('nori').then((v) => setRows(v && v.length >= 2 ? v : FRESH));
  }, []);
  if (!rows) return null;
  const save = (next: NoriRow[]) => {
    setRows(next);
    setKV('nori', next);
  };
  const edit = (i: number, k: keyof NoriRow, v: string) => save(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const label = (r: NoriRow, i: number) => r.name.trim() || (i === 0 ? '自分' : `相手${i}`);
  const members = rows.map((r, i) => ({ name: label(r, i), invest: parseIntLoose(r.invest) ?? 0, payout: parseIntLoose(r.payout) ?? 0 }));
  const s = settle(members);
  const filled = members.some((m) => m.invest || m.payout);
  const me = members[0];
  const myPayout = me.invest + s.share + s.rest;

  return (
    <>
      <div className="label">ノリ打ち精算</div>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="row" style={{ gap: 6 }}>
          <span className="cap" style={{ flex: 1.2 }}>名前</span>
          <span className="cap" style={{ flex: 1 }}>投資（円）</span>
          <span className="cap" style={{ flex: 1 }}>回収（円）</span>
          <span style={{ width: 28 }} />
        </div>
        {rows.map((r, i) => (
          <div key={i} className="row" style={{ gap: 6 }}>
            <input className="field" style={{ flex: 1.2, minWidth: 0, padding: '0 8px' }} placeholder={i === 0 ? '自分' : `相手${i}`} value={r.name} onChange={(e) => edit(i, 'name', e.target.value)} />
            <input className="field" style={{ flex: 1, minWidth: 0, padding: '0 8px', fontWeight: 700 }} inputMode="numeric" value={r.invest} onChange={(e) => edit(i, 'invest', e.target.value)} />
            <input className="field" style={{ flex: 1, minWidth: 0, padding: '0 8px', fontWeight: 700 }} inputMode="numeric" value={r.payout} onChange={(e) => edit(i, 'payout', e.target.value)} />
            <button style={{ width: 28, color: 'var(--text-sub)' }} aria-label="この人を消す" disabled={rows.length <= 2} onClick={() => save(rows.filter((_, j) => j !== i))}>
              {rows.length > 2 && <Icon name="x" size={18} />}
            </button>
          </div>
        ))}
        <div className="row between">
          <button className="chip" onClick={() => save([...rows, { name: '', invest: '', payout: '' }])} disabled={rows.length >= 8}>
            + 人を追加
          </button>
          <button
            className="chip"
            onClick={async () => {
              if (filled && !(await askConfirm('入力した金額を消して、最初からにします。', '消す'))) return;
              save(rows.map((r) => ({ ...r, invest: '', payout: '' })));
            }}
          >
            金額をクリア
          </button>
        </div>
      </div>

      {filled && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="row between">
            <span className="cap">全体の収支（{members.length}人）</span>
            <b className={tone(s.profit)}>{yen(s.profit)}</b>
          </div>
          <div className="row between">
            <span className="cap">1人あたり</span>
            <b className={tone(s.share)} style={{ fontSize: 20 }}>
              {yen(s.share)}
            </b>
          </div>
          {s.rest !== 0 && <div className="cap">割り切れない{num(Math.abs(s.rest))}円は {me.name} の分にしています。</div>}
          <div className="label" style={{ marginTop: 4 }}>
            精算
          </div>
          {s.transfers.length === 0 ? (
            <div className="cap">受け渡しはありません。</div>
          ) : (
            s.transfers.map((t, i) => (
              <div key={i} className="row" style={{ gap: 8, fontSize: 16 }}>
                <b>{t.from}</b>
                <Icon name="right" size={16} color="var(--text-sub)" />
                <b>{t.to}</b>
                <span className="grow" />
                <b>{num(t.amount)}円</b>
              </div>
            ))
          )}
          <button className="btn primary" style={{ marginTop: 6 }} onClick={() => setRecording(true)}>
            自分の分（{yen(s.share + s.rest)}）を記録する
          </button>
          <div className="cap">投資 {num(me.invest)}円・回収 {num(myPayout)}円として記録します。店と機種は次の画面で選べます。</div>
        </div>
      )}
      {recording && (
        <EditRecordSheet
          initial={{ invest: me.invest, payout: myPayout, memo: `ノリ打ち${members.length}人（全体 ${yen(s.profit)}）` }}
          onClose={() => setRecording(false)}
        />
      )}
    </>
  );
}

// ---------------- 換金率（何枚貸し・何枚交換） ----------------
const PRESETS = [
  { lend: 50, coins: 50 },
  { lend: 46, coins: 50 },
  { lend: 46, coins: 52 },
  { lend: 46, coins: 56 },
  { lend: 47, coins: 50 },
];

function Exchange() {
  const toast = useToast();
  const stores = useLiveQuery(() => db.stores.orderBy('name').toArray(), []);
  const [storeId, setStoreId] = useState<string>('');
  const [coins, setCoins] = useState('');
  // 店を選ばないときの値
  const [free, setFree] = useState({ lendPer1000: DEFAULT_COINS_PER_1000, coinsPer1000: DEFAULT_COINS_PER_1000 });
  // 打っている途中の値（欄から離れたときに保存）
  const [typing, setTyping] = useState<{ lend?: string; coins?: string }>({});
  useEffect(() => {
    getKV<string>('lastStoreId').then((id) => id && setStoreId((x) => x || id));
  }, []);
  const store = stores?.find((s) => s.id === storeId);
  const cur = store ?? free;
  const lend = lendRate(cur);
  const rate = coinRate(cur);
  const n = parseIntLoose(coins) ?? 0;

  const save = async (p: { lendPer1000?: number; coinsPer1000?: number }) => {
    if (!store) {
      setFree((x) => ({ ...x, ...p }));
      return;
    }
    await db.stores.update(store.id, p);
    toast(`${store.name} を ${rateLabel({ ...store, ...p })} にしました`);
  };
  const numInput = (k: 'lend' | 'coins', value: number) => (
    <input
      className="field"
      inputMode="numeric"
      style={{ width: 64, height: 44, padding: '0 8px', fontWeight: 700, fontSize: 18, textAlign: 'center' }}
      value={typing[k] ?? String(value)}
      onChange={(e) => setTyping((t) => ({ ...t, [k]: e.target.value }))}
      onBlur={() => {
        const v = parseIntLoose(typing[k] ?? '');
        if (v && v >= 20 && v <= 200 && v !== value) save(k === 'lend' ? { lendPer1000: v } : { coinsPer1000: v });
        setTyping((t) => ({ ...t, [k]: undefined }));
      }}
    />
  );

  return (
    <>
      <div className="label">換金率</div>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <select className="field" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
          <option value="">店を選ばない</option>
          {stores?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}（{rateLabel(s)}）
            </option>
          ))}
        </select>
        <div className="row" style={{ gap: 6, justifyContent: 'center', fontSize: 15, fontWeight: 500 }}>
          {numInput('lend', lend)}
          <span>枚貸し</span>
          <span style={{ width: 8 }} />
          {numInput('coins', rate)}
          <span>枚交換</span>
        </div>
        <div className="cap" style={{ textAlign: 'center' }}>
          1,000円で{lend}枚借りられて、{rate}枚で1,000円に交換{store ? '・変えるとこの店に保存します' : ''}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {PRESETS.map((p) => (
            <button
              key={`${p.lend}-${p.coins}`}
              className={`chip${lend === p.lend && rate === p.coins ? ' on' : ''}`}
              onClick={() => save({ lendPer1000: p.lend, coinsPer1000: p.coins })}
            >
              {rateLabel({ lendPer1000: p.lend, coinsPer1000: p.coins })}
            </button>
          ))}
        </div>
        <label>
          <div className="cap">メダルの枚数</div>
          <input className="field" inputMode="numeric" placeholder="例: 1240" value={coins} onChange={(e) => setCoins(e.target.value)} style={{ fontWeight: 700, fontSize: 20 }} />
        </label>
        <div className="row between">
          <span className="cap">交換すると（{rate}枚交換）</span>
          <b style={{ fontSize: 24 }}>{num(coinsToYen(n, rate))}円</b>
        </div>
        {lend !== rate && (
          <div className="row between">
            <span className="cap">借りると（{lend}枚貸し）</span>
            <b style={{ fontSize: 16 }}>{num(coinsToYen(n, lend))}円分</b>
          </div>
        )}
      </div>
      <div className="cap">記録タブで回収を「枚」で入れると、その店の交換の枚数で円にして保存します。</div>
    </>
  );
}