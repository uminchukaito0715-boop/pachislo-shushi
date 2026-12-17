import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, profitOf, type PlayRecord } from '../db';
import { Back, Icon, Segmented } from '../ui';
import { signed, tone, yen, todayStr, shortDate, shortYen, addMonth } from '../format';
import { byAim, byMachine, byMachineAim, cumulativeSeries, makeLookup, totals, type Lookup, type Row } from '../stats';
import { RecordRow, EditRecordSheet } from './RecordSheets';

const VIEWS = ['狙い目別', '機種別', '機種×狙い目'] as const;
type View = (typeof VIEWS)[number];

export default function StatsScreen() {
  const data = useLiveQuery(async () => {
    const [records, machines, stores] = await Promise.all([db.records.toArray(), db.machines.toArray(), db.stores.toArray()]);
    return { records, lk: makeLookup(machines, stores) };
  }, []);
  const [view, setView] = useState<View>('機種別');
  const [detail, setDetail] = useState<string | null | undefined>(undefined); // machineId（null は未分類）
  const thisMonth = todayStr().slice(0, 7);
  const [ym, setYm] = useState<string | null>(thisMonth); // null は全期間
  const [day, setDay] = useState<string | null>(null);
  const [edit, setEdit] = useState<PlayRecord | null>(null);
  const [addOn, setAddOn] = useState<string | null>(null); // この日付で記録を追加
  const [noAimOpen, setNoAimOpen] = useState(false);

  if (!data) return <div className="screen" />;
  const { records, lk } = data;

  if (noAimOpen) {
    const list = records.filter((r) => !r.aimId).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    return (
      <div className="screen">
        <Back label="集計" onClick={() => setNoAimOpen(false)} />
        <h1 className="h1">狙い目なし {list.length}件</h1>
        <div className="cap">タップして狙い目を選ぶと、登録した期待値が入ります。</div>
        {list.length === 0 && <div className="empty">狙い目なしの記録はありません。</div>}
        {list.slice(0, 300).map((r) => (
          <RecordRow key={r.id} r={r} lk={lk} onClick={() => setEdit(r)} />
        ))}
        {list.length > 300 && <div className="cap">新しい300件を表示しています。</div>}
        {edit && <EditRecordSheet record={edit} onClose={() => setEdit(null)} />}
      </div>
    );
  }

  if (detail !== undefined) {
    return <MachineDetail machineId={detail} records={records.filter((r) => r.machineId === detail)} lk={lk} onBack={() => setDetail(undefined)} />;
  }

  const recs = ym ? records.filter((r) => r.date.startsWith(ym)) : records;
  const t = totals(recs);
  const evDiff = t.evProfit - t.ev;
  const wins = recs.filter((r) => profitOf(r) > 0).length;
  const rows = view === '狙い目別' ? byAim(recs, lk) : view === '機種別' ? byMachine(recs, lk) : byMachineAim(recs, lk);
  const tappable = view !== '狙い目別';
  const [y, m] = (ym ?? thisMonth).split('-');
  const dayRecs = day ? recs.filter((r) => r.date === day).sort((a, b) => a.createdAt - b.createdAt) : [];
  const move = (d: number) => {
    setYm(addMonth(ym ?? thisMonth, d));
    setDay(null);
  };

  return (
    <div className="screen">
      <div className="row between">
        {ym ? (
          <div className="monthnav">
            <button className="navbtn" onClick={() => move(-1)} aria-label="前の月">
              <Icon name="left" />
            </button>
            <h1 className="h1" style={{ fontSize: 22, padding: '0 4px' }}>
              {y}年{Number(m)}月
            </h1>
            <button className="navbtn" onClick={() => move(1)} disabled={ym >= thisMonth} aria-label="次の月">
              <Icon name="right" />
            </button>
          </div>
        ) : (
          <h1 className="h1">全期間</h1>
        )}
        <button
          className={`chip${ym ? '' : ' on'}`}
          onClick={() => {
            setYm(ym ? null : thisMonth);
            setDay(null);
          }}
        >
          全期間
        </button>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="cap" style={{ fontWeight: 500 }}>
          {ym ? (ym === thisMonth ? '今月の収支' : `${Number(m)}月の収支`) : '生涯収支'}
        </div>
        <div className={tone(t.profit)} style={{ fontSize: 32, fontWeight: 700, lineHeight: 1.1 }}>
          {yen(t.profit)}
        </div>
        <div className="kpi" style={{ marginTop: 4 }}>
          {[
            ['回数', `${t.count}回`, ''],
            ['勝率', t.count ? `${Math.round((wins / t.count) * 100)}%` : '—', ''],
            ['期待値計', signed(t.ev), tone(t.ev)],
            ['期待値との差', t.evCount ? signed(evDiff) : '—', t.evCount ? tone(evDiff) : ''],
          ].map(([l, v, c]) => (
            <div key={l} style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '6px 8px' }}>
              <div className="cap" style={{ fontSize: 10, fontWeight: 500 }}>
                {l}
              </div>
              <div className={c} style={{ fontSize: 14, fontWeight: 700 }}>
                {v}
              </div>
            </div>
          ))}
        </div>
        {t.count > t.evCount && (
          <div className="sub" style={{ fontSize: 10 }}>
            期待値との差は、狙い目を入れた記録（{t.evCount}件）だけで比べています。
          </div>
        )}
      </div>

      {records.length > 0 && (
        <MonthlyBars
          records={records}
          selected={ym}
          current={thisMonth}
          onPick={(k) => {
            setYm(k);
            setDay(null);
          }}
        />
      )}
      {ym && <Calendar ym={ym} records={recs} selected={day} onSelect={(d) => setDay(d === day ? null : d)} />}
      {day && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="label">
            {shortDate(day)}の記録 {dayRecs.length ? `（${yen(totals(dayRecs).profit)}）` : ''}
          </div>
          {dayRecs.length ? (
            <>
              {dayRecs.map((r) => (
                <RecordRow key={r.id} r={r} lk={lk} onClick={() => setEdit(r)} />
              ))}
              <div className="cap">記録をタップすると、修正・削除できます。</div>
            </>
          ) : (
            <div className="cap">この日の記録はありません。</div>
          )}
          {day <= todayStr() && (
            <button className="btn small" onClick={() => setAddOn(day)}>
              <Icon name="plus" size={18} />
              &nbsp;この日に記録を追加
            </button>
          )}
        </div>
      )}
      {!day && ym && <div className="cap" style={{ marginTop: -4 }}>日付をタップすると、その日の記録の確認・修正・追加ができます。</div>}
      {records.some((r) => !r.aimId) && (
        <button className="btn small" onClick={() => setNoAimOpen(true)}>
          狙い目なしの記録 {records.filter((r) => !r.aimId).length}件 を見る・付ける
        </button>
      )}

      {recs.length === 0 ? (
        <div className="empty">{records.length === 0 ? 'まだ記録がありません。記録タブから入れると、ここに集計が出ます。' : 'この月の記録はありません。'}</div>
      ) : (
        <>
          <ChartCard records={recs} />
          <Segmented items={VIEWS} value={view} onChange={setView} />
          <StatTable
            head={view === '狙い目別' ? '狙い目' : view === '機種別' ? '機種' : '機種 / 狙い目'}
            rows={rows}
            onTap={tappable ? (r) => setDetail(r.machineId ?? null) : undefined}
          />
        </>
      )}
      {ym && records.length > 0 && <SumCard label="生涯収支" t={totals(records)} />}
      {edit && <EditRecordSheet record={edit} onClose={() => setEdit(null)} />}
      {addOn && <EditRecordSheet initial={{ date: addOn }} onClose={() => setAddOn(null)} />}
    </div>
  );
}

/** 月別の実収支の棒グラフ。横にスクロールでき、棒をタップするとその月へ */
function MonthlyBars({ records, selected, current, onPick }: { records: PlayRecord[]; selected: string | null; current: string; onPick: (ym: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const months = useMemo(() => {
    const t = new Map<string, number>();
    for (const r of records) {
      const k = r.date.slice(0, 7);
      t.set(k, (t.get(k) ?? 0) + profitOf(r));
    }
    if (t.size === 0) return [];
    const keys = [...t.keys()].sort();
    let [y, m] = keys[0].split('-').map(Number);
    const last = current > keys[keys.length - 1] ? current : keys[keys.length - 1];
    const [ey, em] = last.split('-').map(Number);
    const out: { k: string; y: number; m: number; v: number; has: boolean }[] = [];
    while (y < ey || (y === ey && m <= em)) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      out.push({ k, y, m, v: t.get(k) ?? 0, has: t.has(k) });
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
    return out;
  }, [records, current]);

  // 選んだ月（なければいちばん新しい月）が見えるようにスクロール
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sel = selected && el.querySelector(`[data-k="${selected}"]`);
    if (sel) el.scrollLeft = Math.max(0, sel.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - el.clientWidth / 2);
    else el.scrollLeft = el.scrollWidth;
  }, [months, selected]);

  if (months.length === 0) return null;
  const bw = 34;
  const gap = 10;
  const H = 164;
  const top = 18;
  const bot = 40;
  const W = Math.max(330, months.length * (bw + gap) + gap);
  const mx = Math.max(...months.map((e) => e.v), 0);
  const mn = Math.min(...months.map((e) => e.v), 0);
  const rg = mx - mn || 1;
  const Y = (v: number) => top + ((mx - v) / rg) * (H - top - bot);
  const z = Y(0);
  const total = months.reduce((a, e) => a + e.v, 0);
  const wins = months.filter((e) => e.has && e.v > 0).length;
  const count = months.filter((e) => e.has).length;
  const fmt = (v: number) => {
    const a = Math.abs(v);
    return (v > 0 ? '+' : v < 0 ? '−' : '') + (a >= 1e4 ? (a / 1e4).toFixed(a >= 1e5 ? 0 : 1) + '万' : String(a));
  };
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row between">
        <span style={{ fontSize: 13, fontWeight: 700 }}>月別の実収支</span>
        <span className="sub" style={{ fontSize: 11 }}>
          勝ち月 {wins}/{count}
        </span>
      </div>
      <div ref={ref} style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
          <line x1={0} x2={W} y1={z} y2={z} stroke="var(--text-sub)" strokeOpacity={0.4} strokeWidth={1} />
          {months.map((e, i) => {
            const x = gap + i * (bw + gap);
            const y1 = Math.min(Y(e.v), z);
            const h = Math.max(Math.abs(Y(e.v) - z), e.has ? 2 : 0);
            const sel = e.k === selected;
            const col = e.v > 0 ? 'var(--plus)' : e.v < 0 ? 'var(--minus)' : 'var(--text-sub)';
            return (
              <g key={e.k} data-k={e.k} onClick={() => onPick(e.k)} style={{ cursor: 'pointer' }}>
                <rect x={x - gap / 2} y={0} width={bw + gap} height={H} fill={sel ? 'var(--surface-2)' : 'transparent'} rx={6} />
                {e.has && <rect x={x} y={y1} width={bw} height={h} rx={3} fill={col} fillOpacity={selected && !sel ? 0.45 : 0.9} />}
                {e.has && (
                  <text x={x + bw / 2} y={e.v >= 0 ? y1 - 4 : y1 + h + 11} textAnchor="middle" fontSize={9} fontWeight={sel ? 700 : 500} fill={col}>
                    {fmt(e.v)}
                  </text>
                )}
                <text x={x + bw / 2} y={H - 12} textAnchor="middle" fontSize={10} fontWeight={sel ? 700 : 500} fill={sel ? 'var(--text)' : 'var(--text-sub)'}>
                  {`${e.m}月`}
                </text>
                {(e.m === 1 || i === 0) && (
                  <text x={x + bw / 2} y={H - 1} textAnchor="middle" fontSize={8} fill="var(--text-sub)">
                    {e.y}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="row between" style={{ fontSize: 11, color: 'var(--text-sub)', fontWeight: 500 }}>
        <span>棒をタップでその月へ</span>
        <span>
          合計 <b className={tone(total)}>{yen(total)}</b>
        </span>
      </div>
    </div>
  );
}

function Calendar({ ym, records, selected, onSelect }: { ym: string; records: PlayRecord[]; selected: string | null; onSelect: (d: string) => void }) {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const byDay = new Map<string, number>();
  for (const r of records) byDay.set(r.date, (byDay.get(r.date) ?? 0) + profitOf(r));
  const today = todayStr();
  const cells = [];
  for (let i = 0; i < first; i++) cells.push(<div key={`b${i}`} className="d blank" />);
  for (let d = 1; d <= days; d++) {
    const ds = `${ym}-${String(d).padStart(2, '0')}`;
    const p = byDay.get(ds);
    const cls = ['d', p == null ? '' : p > 0 ? 'p' : p < 0 ? 'n' : '', ds === today ? 'today' : '', ds === selected ? 'sel' : ''].join(' ');
    cells.push(
      <button key={ds} className={cls} onClick={() => onSelect(ds)}>
        <span>{d}</span>
        {p != null && <span className={`a ${tone(p)}`}>{shortYen(p)}</span>}
      </button>,
    );
  }
  return (
    <div className="card" style={{ padding: 10 }}>
      <div className="cal">
        {['日', '月', '火', '水', '木', '金', '土'].map((w) => (
          <div key={w} className="wd">
            {w}
          </div>
        ))}
        {cells}
      </div>
    </div>
  );
}

function SumCard({ label, t }: { label: string; t: ReturnType<typeof totals> }) {
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <div className="cap" style={{ fontWeight: 500 }}>
        {label}
      </div>
      <div className={`big ${tone(t.profit)}`}>{yen(t.profit)}</div>
      <div className="sub" style={{ fontSize: 10 }}>
        {t.count}回 ・ 期待値計 {signed(t.ev)}
      </div>
    </div>
  );
}

export function StatTable({ head, rows, onTap }: { head: string; rows: Row[]; onTap?: (r: Row) => void }) {
  const cls = `tr${onTap ? '' : ' noch'}`;
  return (
    <div className="table">
      <div className={`${cls} head`}>
        <span>{head}</span>
        <span className="r">回数</span>
        <span className="r">収支</span>
        <span className="r">勝率</span>
        <span className="r">期待値計</span>
        {onTap && <span />}
      </div>
      {rows.map((r) => {
        const inner = (
          <>
            <span className="n">{r.label}</span>
            <span className="r">{r.count}</span>
            <span className={`r ${tone(r.profit)}`} style={{ fontWeight: 700 }}>
              {signed(r.profit)}
            </span>
            <span className="r">{Math.round((r.wins / r.count) * 100)}%</span>
            <span className={`r ${tone(r.ev)}`}>{signed(r.ev)}</span>
            {onTap && <Icon name="right" size={16} color="var(--text-sub)" />}
          </>
        );
        return onTap ? (
          <button key={r.key} className={cls} onClick={() => onTap(r)}>
            {inner}
          </button>
        ) : (
          <div key={r.key} className={cls}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}

function ChartCard({ records }: { records: PlayRecord[] }) {
  const s = useMemo(() => cumulativeSeries(records), [records]);
  const n = s.ev.length;
  const diff = s.actual[n - 1] - s.ev[n - 1];
  const W = 330;
  const H = 150;
  const max = Math.max(...s.ev, ...s.actual, 1);
  const min = Math.min(...s.ev, ...s.actual, 0);
  const pad = (max - min) * 0.06 || 1;
  const X = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * W);
  const Y = (v: number) => H - ((v - (min - pad)) / (max - min + pad * 2)) * H;
  const pts = (a: number[]) => a.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const quads = [];
  for (let i = 0; i < n - 1; i++) {
    const up = s.actual[i] + s.actual[i + 1] >= s.ev[i] + s.ev[i + 1];
    quads.push(
      <polygon
        key={i}
        points={`${X(i)},${Y(s.ev[i])} ${X(i + 1)},${Y(s.ev[i + 1])} ${X(i + 1)},${Y(s.actual[i + 1])} ${X(i)},${Y(s.actual[i])}`}
        fill={up ? 'var(--plus)' : 'var(--minus)'}
        fillOpacity={0.22}
      />,
    );
  }
  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row between">
        <span style={{ fontSize: 13, fontWeight: 700 }}>期待値と実収支（累計）</span>
        {n > 1 && (
          <span className={`badge ${tone(diff)}`} style={{ border: 0, fontSize: 12 }}>
            差 {yen(diff)} {diff >= 0 ? '上振れ' : '下振れ'}
          </span>
        )}
      </div>
      {n > 1 ? (
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="none" style={{ height: 150, display: 'block' }}>
          {[1, 2, 3].map((g) => (
            <line key={g} x1={0} x2={W} y1={(H * g) / 4} y2={(H * g) / 4} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          {min < 0 && <line x1={0} x2={W} y1={Y(0)} y2={Y(0)} stroke="var(--text-sub)" strokeOpacity={0.4} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
          {quads}
          <polyline points={pts(s.ev)} fill="none" stroke="var(--text-sub)" strokeWidth={2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
          <polyline points={pts(s.actual)} fill="none" stroke="var(--accent)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <div className="cap" style={{ padding: '24px 0', textAlign: 'center' }}>
          期待値が入った記録が2件以上になるとグラフが出ます。
        </div>
      )}
      <div className="row" style={{ gap: 16, fontSize: 11, color: 'var(--text-sub)', fontWeight: 500 }}>
        <span className="row" style={{ gap: 6 }}>
          <svg width="18" height="4">
            <line x1="0" y1="2" x2="18" y2="2" stroke="var(--text-sub)" strokeWidth="2.5" strokeDasharray="4 3" />
          </svg>
          期待値の累計
        </span>
        <span className="row" style={{ gap: 6 }}>
          <svg width="18" height="4">
            <line x1="0" y1="2" x2="18" y2="2" stroke="var(--accent)" strokeWidth="2.5" />
          </svg>
          実収支の累計
        </span>
      </div>
      <div className="sub" style={{ fontSize: 10 }}>
        期待値が入っている記録だけで比べています（pRecordから取り込んだ記録は入りません）。
      </div>
    </div>
  );
}

function MachineDetail({ machineId, records, lk, onBack }: { machineId: string | null; records: PlayRecord[]; lk: Lookup; onBack: () => void }) {
  const [edit, setEdit] = useState<PlayRecord | null>(null);
  const name = (machineId && lk.machines.get(machineId)?.name) || '未分類';
  const t = totals(records);
  const diff = t.profit - t.ev;
  const sorted = [...records].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  return (
    <div className="screen">
      <Back label="集計" onClick={onBack} />
      <h1 className="h1">{name}</h1>
      <div className="kpi">
        {[
          ['回数', `${t.count}回`, ''],
          ['収支', signed(t.profit), tone(t.profit)],
          ['期待値計', signed(t.ev), tone(t.ev)],
          ['差', signed(diff), tone(diff)],
        ].map(([l, v, c]) => (
          <div key={l} className="card">
            <div className="cap" style={{ fontSize: 11, fontWeight: 500 }}>
              {l}
            </div>
            <div className={`v ${c}`}>{v}</div>
          </div>
        ))}
      </div>
      {machineId && (
        <>
          <div className="label">狙い目別</div>
          <StatTable head="狙い目" rows={byAim(records, lk)} />
        </>
      )}
      <div className="label">記録（新しい順）</div>
      {sorted.map((r) => (
        <RecordRow key={r.id} r={r} lk={lk} onClick={() => setEdit(r)} />
      ))}
      {edit && <EditRecordSheet record={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
