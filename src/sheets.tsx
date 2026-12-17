import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, newId, addMachineToStore, findOrCreateMachine, findOrCreateStore, type Aim, type Machine } from './db';
import { Icon, Sheet, SheetTitle, Keypad, applyKey } from './ui';
import { signed } from './format';

// ---------------- 店を選ぶ ----------------
export function StorePickerSheet({ currentId, onPick, onClose }: { currentId: string | null; onPick: (id: string) => void; onClose: () => void }) {
  const stores = useLiveQuery(() => db.stores.orderBy('name').toArray(), []) ?? [];
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const add = async () => {
    if (!name.trim()) return;
    const s = await findOrCreateStore(name);
    onPick(s.id);
  };
  return (
    <Sheet onClose={onClose}>
      <SheetTitle title="店を選ぶ" onClose={onClose} />
      {stores.length > 0 && (
        <div className="list">
          {stores.map((s) => (
            <button key={s.id} className="item" onClick={() => onPick(s.id)}>
              <div className="grow">
                <div className="t">{s.name}</div>
                <div className="s">{s.machineIds.length}機種</div>
              </div>
              {s.id === currentId && <Icon name="check" color="var(--accent)" />}
            </button>
          ))}
        </div>
      )}
      {adding ? (
        <div className="row">
          <input className="field grow" autoFocus placeholder="店名" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <button className="btn primary small" style={{ width: 80 }} onClick={add}>
            追加
          </button>
        </div>
      ) : (
        <button className="link" onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} />
          店を追加
        </button>
      )}
      <div className="cap">URLからの機種一覧の取り込みは「設定 → 店」からできます。</div>
    </Sheet>
  );
}

// ---------------- 機種を選ぶ ----------------
export function MachinePickerSheet({
  storeId,
  currentId,
  ranked,
  onPick,
  onClose,
}: {
  storeId: string | null;
  currentId: string | null;
  /** 前回・よく打つ順の機種ID */
  ranked: string[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const data = useLiveQuery(async () => {
    const store = storeId ? await db.stores.get(storeId) : null;
    const all = await db.machines.toArray();
    const ids = store ? new Set(store.machineIds) : null;
    return { store, machines: ids ? all.filter((m) => ids.has(m.id)) : all };
  }, [storeId]);
  const counts = useLiveQuery(async () => {
    const c = new Map<string, number>();
    const rs = storeId ? await db.records.where('storeId').equals(storeId).toArray() : await db.records.toArray();
    for (const r of rs) if (r.machineId) c.set(r.machineId, (c.get(r.machineId) ?? 0) + 1);
    return c;
  }, [storeId]);

  const norm = (s: string) => s.toLowerCase().replace(/\s/g, '').normalize('NFKC');
  const machines = data?.machines ?? [];
  const byId = new Map(machines.map((m) => [m.id, m]));
  const hit = (m: Machine) => !q || norm(m.name).includes(norm(q));
  const top = ranked.map((id) => byId.get(id)).filter((m): m is Machine => !!m && hit(m)).slice(0, 5);
  const topIds = new Set(top.map((m) => m.id));
  const rest = machines.filter((m) => !topIds.has(m.id) && hit(m)).sort((a, b) => a.name.localeCompare(b.name, 'ja'));

  const addNew = async () => {
    const m = storeId ? await addMachineToStore(storeId, q) : await findOrCreateMachine(q);
    onPick(m.id);
  };

  const row = (m: Machine) => (
    <button key={m.id} className="item" onClick={() => onPick(m.id)}>
      <div className="grow t ellipsis">{m.name}</div>
      <span className="sub" style={{ fontSize: 13 }}>
        {m.id === ranked[0] ? '前回 ・ ' : ''}
        {counts?.get(m.id) ?? 0}回
      </span>
      {m.id === currentId && <Icon name="check" color="var(--accent)" />}
    </button>
  );

  return (
    <Sheet onClose={onClose} tall>
      <SheetTitle title="機種を選ぶ" onClose={onClose} />
      <div className="search" style={{ position: 'relative' }}>
        <Icon name="search" size={18} color="var(--text-sub)" />
        <input className="field" autoFocus placeholder="機種名の一部で検索（例: 北斗）" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {top.length > 0 && (
        <>
          <div className="label" style={{ fontSize: 12 }}>
            前回・よく打つ
          </div>
          <div className="list">{top.map(row)}</div>
        </>
      )}
      <div className="label" style={{ fontSize: 12 }}>
        {data?.store ? `${data.store.name}の機種` : 'すべての機種'}
        {q ? `（「${q}」を含む ${rest.length}件）` : `（${rest.length + top.length}）`}
      </div>
      {rest.length > 0 && <div className="list">{rest.map(row)}</div>}
      {machines.length === 0 && !q && <div className="cap">まだ機種がありません。設定で店の機種一覧を取り込むか、下から追加してください。</div>}
      {q.trim() && (
        <button className="link" onClick={addNew}>
          <Icon name="plus" size={18} />「{q.trim()}」で新しい機種を追加
        </button>
      )}
    </Sheet>
  );
}

// ---------------- 狙い目を追加・編集 ----------------
const DEFAULT_AIMS = ['天井狙い', 'ゾーン狙い', '朝イチ リセット', '有利区間リセット', 'CZ間天井', 'ヤメ時狙い'];

export function AimSheet({
  machine,
  aim,
  onSaved,
  onClose,
  onDelete,
}: {
  machine: Machine;
  /** 編集するときの狙い目 */
  aim?: Aim;
  onSaved: (aimId: string) => void;
  onClose: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(aim?.name ?? '');
  const [ev, setEv] = useState(aim ? String(Math.abs(aim.ev)) : '');
  const [neg, setNeg] = useState(aim ? aim.ev < 0 : false);
  const allAims = useLiveQuery(() => db.machines.toArray(), []);
  const suggestions = useMemo(() => {
    const names = new Set(DEFAULT_AIMS);
    for (const m of allAims ?? []) for (const a of m.aims) names.add(a.name);
    const mine = new Set(machine.aims.filter((a) => a.id !== aim?.id).map((a) => a.name));
    return [...names].filter((n) => !mine.has(n));
  }, [allAims, machine, aim]);

  const evNum = (Number(ev) || 0) * (neg ? -1 : 1);
  const save = async () => {
    const n = name.trim();
    if (!n) return;
    const cur = (await db.machines.get(machine.id))!;
    let id = aim?.id;
    if (aim) {
      await db.machines.update(machine.id, { aims: cur.aims.map((a) => (a.id === aim.id ? { ...a, name: n, ev: evNum } : a)) });
    } else {
      id = newId();
      await db.machines.update(machine.id, { aims: [...cur.aims, { id, name: n, ev: evNum }] });
    }
    onSaved(id!);
  };

  return (
    <Sheet onClose={onClose}>
      <SheetTitle title={`${aim ? '狙い目を編集' : '狙い目を追加'}（${machine.name}）`} />
      <div>
        <div className="cap" style={{ marginBottom: 4 }}>
          狙い目の名前
        </div>
        <input className="field" placeholder="例: 天井狙い" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="chips">
        {suggestions.map((s) => (
          <button key={s} className={`chip${s === name ? ' on' : ''}`} onClick={() => setName(s)}>
            {s}
          </button>
        ))}
      </div>
      <div>
        <div className="cap" style={{ marginBottom: 4 }}>
          1回あたりの期待値（円）
        </div>
        <div className="row">
          <div className="field grow row" style={{ border: '2px solid var(--accent)', fontWeight: 500 }}>
            {ev ? signed(evNum) : <span className="sub">0</span>}
          </div>
          <button className="btn small" style={{ width: 64 }} onClick={() => setNeg((v) => !v)}>
            ±
          </button>
        </div>
      </div>
      <Keypad onKey={(k) => setEv((v) => applyKey(v, k, 7))} />
      <div className="row" style={{ gap: 8 }}>
        {onDelete && (
          <button className="btn danger" style={{ width: 110 }} onClick={onDelete}>
            削除
          </button>
        )}
        <button className="btn primary grow" disabled={!name.trim()} onClick={save}>
          {aim ? '保存する' : '追加して選ぶ'}
        </button>
      </div>
      {!aim && <div className="cap">この狙い目と期待値は、どの店の{machine.name}でも使えます。</div>}
    </Sheet>
  );
}
