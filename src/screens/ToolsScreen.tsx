import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getKV, setKV, coinRate, coinsToYen, DEFAULT_COINS_PER_1000 } from '../db';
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

// ---------------- 交換率の換算 ----------------
const PRESETS = [
  { coins: 50, label: '等価' },
  { coins: 52, label: '5.2枚' },
  { coins: 55, label: '5.5枚' },
  { coins: 56, label: '5.6枚' },
  { coins: 60, label: '6.0枚' },
];

function Exchange() {
  const toast = useToast();
  const stores = useLiveQuery(() => db.stores.orderBy('name').toArray(), []);
  const [storeId, setStoreId] = useState<string>('');
  const [coins, setCoins] = useState('');
  const [custom, setCustom] = useState('');
  const [other, setOther] = useState<string | null>(null); // 「ほか」の欄に打っている途中の値
  useEffect(() => {
    getKV<string>('lastStoreId').then((id) => id && setStoreId((x) => x || id));
  }, []);
  const store = stores?.find((s) => s.id === storeId);
  const rate = store ? coinRate(store) : Number(custom) || DEFAULT_COINS_PER_1000;
  const n = parseIntLoose(coins) ?? 0;

  const setRate = async (c: number) => {
    if (!store) {
      setCustom(String(c));
      return;
    }
    await db.stores.update(store.id, { coinsPer1000: c });
    toast(`${store.name} を ${c}枚=千円 にしました`);
  };

  return (
    <>
      <div className="label">メダルを円に換算</div>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <select className="field" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
          <option value="">店を選ばない</option>
          {stores?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}（{coinRate(s)}枚）
            </option>
          ))}
        </select>
        <div>
          <div className="cap" style={{ marginBottom: 6 }}>
            交換率（1,000円になる枚数）{store ? '・選ぶとこの店に保存します' : ''}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {PRESETS.map((p) => (
              <button key={p.coins} className={`chip${rate === p.coins ? ' on' : ''}`} onClick={() => setRate(p.coins)}>
                {p.label}（{p.coins}）
              </button>
            ))}
            <input
              className="field"
              inputMode="numeric"
              placeholder="ほか"
              style={{ width: 72, height: 36, padding: '0 8px' }}
              value={other ?? (PRESETS.some((p) => p.coins === rate) ? '' : String(rate))}
              onChange={(e) => setOther(e.target.value)}
              onBlur={() => {
                const v = parseIntLoose(other ?? '');
                if (v && v >= 20 && v <= 200) setRate(v);
                setOther(null);
              }}
            />
          </div>
        </div>
        <label>
          <div className="cap">メダルの枚数</div>
          <input className="field" inputMode="numeric" placeholder="例: 1240" value={coins} onChange={(e) => setCoins(e.target.value)} style={{ fontWeight: 700, fontSize: 20 }} />
        </label>
        <div className="row between">
          <span className="cap">
            {num(n)}枚 ÷ {rate}枚 × 1,000円
          </span>
          <b style={{ fontSize: 24 }}>{num(coinsToYen(n, rate))}円</b>
        </div>
      </div>
      <div className="cap">記録タブで回収を入れるときも「枚」を選ぶと、ここで決めた店の交換率で円にして保存します。</div>
    </>
  );
}
