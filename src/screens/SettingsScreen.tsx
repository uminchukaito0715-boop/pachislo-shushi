import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, findOrCreateStore, findOrCreateMachine, resetAll, type Machine } from '../db';
import { Back, Check, Icon, Segmented, Sheet, SheetTitle, useToast, askConfirm, showAlert } from '../ui';
import { num, signed, tone, yen, shortDate, todayStr } from '../format';
import { exportBackupCsv, exportPRecordCsv, importBackupCsv, previewPRecord, commitPRecord, downloadText, type PRecordPreview } from '../csv';
import { extractFromHtml, extractFromText, diffWithCurrent, type ImportCandidate } from '../extract';
import { AimSheet } from '../sheets';
import { noFetchSite } from '../policy';
import { IS_ARTIFACT, CAN_FETCH_PAGES, saveFile } from '../remote';

type Nav =
  | { p: 'top' }
  | { p: 'stores' }
  | { p: 'store'; id: string }
  | { p: 'import'; id: string; mode: 'URLから' | '貼り付け' }
  | { p: 'machines' }
  | { p: 'machine'; id: string; from: Nav }
  | { p: 'precord' };

export default function SettingsScreen() {
  const [nav, setNav] = useState<Nav>({ p: 'top' });
  switch (nav.p) {
    case 'top':
      return <Top go={setNav} />;
    case 'stores':
      return <Stores go={setNav} />;
    case 'store':
      return <StoreDetail id={nav.id} go={setNav} />;
    case 'import':
      return <ImportMachines id={nav.id} initialMode={nav.mode} go={setNav} />;
    case 'machines':
      return <Machines go={setNav} />;
    case 'machine':
      return <MachineEdit id={nav.id} back={() => setNav(nav.from)} />;
    case 'precord':
      return <PRecordImport go={setNav} />;
  }
}

const fmtTime = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function Item({ icon, title, sub, right, onClick }: { icon?: string; title: string; sub?: string; right?: React.ReactNode; onClick?: () => void }) {
  return (
    <button className="item" onClick={onClick}>
      {icon && <Icon name={icon} color="var(--accent)" />}
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="t ellipsis">{title}</div>
        {sub && <div className="s">{sub}</div>}
      </div>
      {right}
      {onClick && <Icon name="right" size={16} color="var(--text-sub)" />}
    </button>
  );
}

// ---------------- トップ ----------------
function Top({ go }: { go: (n: Nav) => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const counts = useLiveQuery(async () => {
    const [stores, machines, records] = await Promise.all([db.stores.count(), db.machines.toArray(), db.records.count()]);
    return { stores, machines: machines.length, aims: machines.reduce((s, m) => s + m.aims.length, 0), records };
  }, []);

  const [resetOpen, setResetOpen] = useState(false);
  const exportCsv = async (kind: 'precord' | 'backup') => {
    const text = kind === 'precord' ? await exportPRecordCsv() : await exportBackupCsv();
    const name = kind === 'precord' ? `収支詳細_${todayStr()}.csv` : `パチスロ収支_全部_${todayStr()}.csv`;
    if (IS_ARTIFACT) {
      const r = await saveFile(name, text);
      if (r === 'saved') toast('CSVを書き出しました');
      else if (r === 'unavailable') await showAlert('この画面ではファイルを保存できません。ブラウザで claude.ai を開いてやり直してください。');
      return;
    }
    downloadText(name, text);
    toast('CSVを書き出しました');
  };
  const importCsv = async (file: File) => {
    try {
      const r = await importBackupCsv(await file.text());
      await showAlert(`読み込みました。\n記録 ${r.records}件（同じ記録 ${r.skipped}件は飛ばしました）\n店 +${r.stores} ・ 機種 +${r.machines}`);
    } catch (e) {
      await showAlert(`読み込めませんでした。\n${(e as Error).message}`);
    }
  };

  return (
    <div className="screen">
      <h1 className="h1">設定</h1>
      <div className="label">店と機種</div>
      <div className="list">
        <Item icon="store" title="店" sub={`${counts?.stores ?? 0}店 ・ 機種一覧の取り込み`} onClick={() => go({ p: 'stores' })} />
        <Item icon="book" title="機種・狙い目・期待値" sub={`${counts?.machines ?? 0}機種 ・ 狙い目 ${counts?.aims ?? 0}件`} onClick={() => go({ p: 'machines' })} />
      </div>
      <div className="label">データ（記録 {counts?.records ?? 0}件）</div>
      <div className="list">
        <Item icon="download" title="pRecord形式で書き出す" sub="記録だけ。pRecordの収支詳細CSVと同じ形" onClick={() => exportCsv('precord')} />
        <Item icon="file" title="pRecord形式を読み込む" sub="pRecordやこのアプリの収支詳細CSV（今のデータに足します）" onClick={() => go({ p: 'precord' })} />
      </div>
      <div className="label">全部入りバックアップ</div>
      <div className="list">
        <Item icon="download" title="全部入りで書き出す" sub="記録・店の機種一覧・狙い目と期待値" onClick={() => exportCsv('backup')} />
        <Item icon="upload" title="全部入りを読み込む" sub="全部入りで書き出したCSVから戻す（今のデータに足します）" onClick={() => fileRef.current?.click()} />
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) importCsv(f);
        }}
      />
      <div className="label">リセット</div>
      <div className="list">
        <button className="item row" style={{ gap: 12, textAlign: 'left', width: '100%' }} onClick={() => setResetOpen(true)}>
          <Icon name="trash" size={20} color="var(--minus)" />
          <div className="grow">
            <div style={{ fontSize: 15, fontWeight: 500, color: 'var(--minus)' }}>すべてのデータを消す</div>
            <div className="cap">記録・店と機種・狙い目と期待値・稼働中の記録。元に戻せません</div>
          </div>
        </button>
      </div>
      {resetOpen && <ResetSheet onClose={() => setResetOpen(false)} onBackup={() => exportCsv('backup')} />}
      <div className="cap">
        {IS_ARTIFACT
          ? 'データは claude.ai のあなたのアカウントに保存され、スマホとPCで同じ記録が見られます。念のため、ときどきCSVで書き出しておくと安心です。'
          : 'データはこの端末の中だけに保存されます。機種変更やブラウザのデータ削除の前に、CSVで書き出してください。'}
      </div>
    </div>
  );
}

// ---------------- 全部リセット ----------------
function ResetSheet({ onClose, onBackup }: { onClose: () => void; onBackup: () => Promise<void> }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [backedUp, setBackedUp] = useState(false);
  const ok = text.trim() === '消す';
  const run = async () => {
    if (!ok) return;
    await resetAll();
    try {
      localStorage.removeItem('pachislo-shushi-cache-v1');
    } catch {
      /* 使えない環境では何もしない */
    }
    toast('すべてのデータを消しました');
    onClose();
    // 記録タブなどが古い状態を持っていないよう、読み込み直す
    setTimeout(() => location.reload(), 600);
  };
  return (
    <Sheet onClose={onClose}>
      <SheetTitle title="すべてのデータを消す" onClose={onClose} />
      <div className="cap" style={{ fontSize: 14 }}>
        記録、店と機種一覧、狙い目と期待値、稼働中の記録、ノリ打ちの入力をすべて消します。消したあとは元に戻せません。
      </div>
      <button
        className="btn small"
        onClick={async () => {
          await onBackup();
          setBackedUp(true);
        }}
      >
        <Icon name="download" size={18} />
        &nbsp;{backedUp ? 'もう一度バックアップを書き出す' : '先に全部入りバックアップを書き出す'}
      </button>
      <label>
        <div className="cap">消すときは「消す」と入力してください</div>
        <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="消す" />
      </label>
      <button className="btn danger" disabled={!ok} onClick={run}>
        すべて消す
      </button>
    </Sheet>
  );
}

// ---------------- 店 ----------------
function Stores({ go }: { go: (n: Nav) => void }) {
  const stores = useLiveQuery(() => db.stores.orderBy('name').toArray(), []) ?? [];
  const [name, setName] = useState('');
  const add = async () => {
    if (!name.trim()) return;
    const s = await findOrCreateStore(name);
    setName('');
    go({ p: 'store', id: s.id });
  };
  return (
    <div className="screen">
      <Back label="設定" onClick={() => go({ p: 'top' })} />
      <h1 className="h1">店</h1>
      {stores.length > 0 && (
        <div className="list">
          {stores.map((s) => (
            <Item
              key={s.id}
              title={s.name}
              sub={`${s.machineIds.length}機種${s.lastImportedAt ? ` ・ 最後の取り込み ${fmtTime(s.lastImportedAt)}` : ''}`}
              onClick={() => go({ p: 'store', id: s.id })}
            />
          ))}
        </div>
      )}
      <div className="label">店を追加</div>
      <div className="row">
        <input className="field grow" placeholder="店名" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn primary small" style={{ width: 80 }} onClick={add} disabled={!name.trim()}>
          追加
        </button>
      </div>
    </div>
  );
}

function StoreDetail({ id, go }: { id: string; go: (n: Nav) => void }) {
  const toast = useToast();
  const store = useLiveQuery(() => db.stores.get(id), [id]);
  const machines = useLiveQuery(async () => {
    const s = await db.stores.get(id);
    return s ? (await db.machines.bulkGet(s.machineIds)).filter((m): m is Machine => !!m).sort((a, b) => a.name.localeCompare(b.name, 'ja')) : [];
  }, [id]);
  const [showMachines, setShowMachines] = useState(false);
  if (!store) return <div className="screen" />;
  // Artifact ではほかのサイトを読めないので、URLからの取り込みは使わない
  const banned = !CAN_FETCH_PAGES
    ? { name: 'このアプリ', reason: 'ではほかのサイトを直接読めません' }
    : noFetchSite(store.url);

  const remove = async () => {
    const n = await db.records.where('storeId').equals(id).count();
    if (!(await askConfirm(`「${store.name}」を削除します。${n ? `この店の記録${n}件は消えずに「未分類の店」になります。` : ''}`, '削除する'))) return;
    await db.transaction('rw', db.stores, db.records, async () => {
      await db.records.where('storeId').equals(id).modify({ storeId: null });
      await db.stores.delete(id);
    });
    toast('削除しました');
    go({ p: 'stores' });
  };

  return (
    <div className="screen">
      <Back label="店" onClick={() => go({ p: 'stores' })} />
      <h1 className="h1">{store.name}</h1>
      <label>
        <div className="cap">店名</div>
        <input className="field" defaultValue={store.name} onBlur={(e) => e.target.value.trim() && db.stores.update(id, { name: e.target.value.trim() })} />
      </label>
      <label>
        <div className="cap">店のページのURL（設置機種の一覧のページ）</div>
        <input className="field" type="url" inputMode="url" placeholder="https://" defaultValue={store.url} onBlur={(e) => db.stores.update(id, { url: e.target.value.trim() })} />
      </label>
      <div className="list">
        <Item
          title="設置機種"
          sub={store.lastImportedAt ? `最後の取り込み: ${fmtTime(store.lastImportedAt)}` : 'まだ取り込んでいません'}
          right={<span className="sub" style={{ fontSize: 13 }}>{store.machineIds.length}機種</span>}
          onClick={() => setShowMachines((v) => !v)}
        />
        {showMachines &&
          machines?.map((m) => (
            <Item key={m.id} title={m.name} sub={m.aims.length ? m.aims.map((a) => a.name).join('・') : '狙い目なし'} onClick={() => go({ p: 'machine', id: m.id, from: { p: 'store', id } })} />
          ))}
      </div>
      {banned ? (
        <>
          <button className="btn primary small" onClick={() => go({ p: 'import', id, mode: '貼り付け' })}>
            貼り付けで取り込む
          </button>
          <div className="cap">
            {banned.name}は{banned.reason}。店のページをブラウザで開き、機種一覧をコピーして貼り付けてください（ページ全体を「すべて選択」でコピーしても大丈夫です）。
          </div>
        </>
      ) : (
        <>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary small" onClick={() => go({ p: 'import', id, mode: 'URLから' })}>
              URLから取り込む
            </button>
            <button className="btn small" onClick={() => go({ p: 'import', id, mode: '貼り付け' })}>
              貼り付けで取り込む
            </button>
          </div>
          <div className="cap">取り込みはボタンを押したときに1回だけ読みます。自動取得が禁止されているサイトでは「貼り付け」を使ってください。</div>
        </>
      )}
      {store.url && (
        <a className="link" href={store.url} target="_blank" rel="noopener noreferrer">
          店のページをブラウザで開く ›
        </a>
      )}
      <div className="spacer" />
      <button className="btn danger" onClick={remove}>
        この店を削除
      </button>
    </div>
  );
}

// ---------------- 機種一覧の取り込み ----------------
function ImportMachines({ id, initialMode, go }: { id: string; initialMode: 'URLから' | '貼り付け'; go: (n: Nav) => void }) {
  const toast = useToast();
  const store = useLiveQuery(() => db.stores.get(id), [id]);
  const [mode, setMode] = useState(initialMode);
  const [url, setUrl] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cands, setCands] = useState<ImportCandidate[] | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  if (!store) return <div className="screen" />;
  const urlValue = url ?? store.url;
  const banned = !CAN_FETCH_PAGES
    ? { name: 'このアプリ', reason: 'ではほかのサイトを直接読めません' }
    : noFetchSite(urlValue);

  const showResult = async (names: string[]) => {
    const current = (await db.machines.bulkGet(store.machineIds)).filter((m): m is Machine => !!m).map((m) => m.name);
    setCands(diffWithCurrent(names, current, store.lastImportedAt == null && current.length === 0));
    if (names.length === 0) setError('機種名を見つけられませんでした。「貼り付け」を試すか、ページの作りに合わせた抜き出し方を追加してください。');
  };

  const fetchUrl = async () => {
    setError('');
    setCands(null);
    if (!/^https?:\/\//.test(urlValue)) return setError('http:// か https:// で始まるURLを入れてください');
    if (banned) return;
    setBusy(true);
    try {
      if (urlValue !== store.url) await db.stores.update(id, { url: urlValue });
      const res = await fetch(`/.netlify/functions/fetch-page?url=${encodeURIComponent(urlValue)}`);
      const body = await res.json().catch(() => ({ error: `読み込めませんでした（${res.status}）` }));
      if (!res.ok) {
        setError(body.error ?? '読み込めませんでした');
        if (body.reason === 'robots') setMode('貼り付け');
        return;
      }
      await showResult(extractFromHtml(body.html, body.finalUrl ?? urlValue));
    } catch {
      setError('通信できませんでした。電波のある所でやり直すか、「貼り付け」を使ってください。');
    } finally {
      setBusy(false);
    }
  };

  const fromPaste = async () => {
    setError('');
    await showResult(extractFromText(paste));
  };

  const save = async () => {
    if (!cands) return;
    const ids: string[] = [];
    for (const c of cands) if (c.checked && c.name.trim()) ids.push((await findOrCreateMachine(c.name)).id);
    await db.stores.update(id, { machineIds: [...new Set(ids)], lastImportedAt: Date.now() });
    toast(`${ids.length}機種を保存しました`);
    go({ p: 'store', id });
  };

  const toggleAll = () => {
    if (!cands) return;
    const all = cands.every((c) => c.checked);
    setCands(cands.map((c) => ({ ...c, checked: !all })));
  };

  const nNew = cands?.filter((c) => c.status === 'new').length ?? 0;
  const nGone = cands?.filter((c) => c.status === 'gone').length ?? 0;
  const nChecked = cands?.filter((c) => c.checked).length ?? 0;

  return (
    <div className="screen">
      <Back label={store.name} onClick={() => go({ p: 'store', id })} />
      <h1 className="h1">機種一覧の取り込み</h1>
      <Segmented items={['URLから', '貼り付け'] as const} value={mode} onChange={(m) => { setMode(m); setError(''); }} />
      {mode === 'URLから' ? (
        <div className="row">
          <input className="field grow" type="url" inputMode="url" placeholder="https://" value={urlValue} onChange={(e) => setUrl(e.target.value)} />
          <button className="btn primary small" style={{ width: 96 }} onClick={fetchUrl} disabled={busy || !!banned}>
            {busy ? '読込中…' : '読み込む'}
          </button>
        </div>
      ) : (
        <>
          <textarea className="field" style={{ minHeight: 140 }} placeholder="店のページの機種一覧をコピーして、ここに貼り付けてください" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <button className="btn primary small" onClick={fromPaste} disabled={!paste.trim()}>
            機種名を抜き出す
          </button>
        </>
      )}
      {mode === 'URLから' && banned && (
        <div className="cap minus">
          {banned.name}は{banned.reason}。「貼り付け」で取り込んでください。
        </div>
      )}
      {error && <div className="cap minus">{error}</div>}
      {cands && cands.length > 0 && (
        <>
          <div className="row">
            <b style={{ fontSize: 14 }}>{cands.filter((c) => c.status !== 'gone').length}件を抽出</b>
            {nNew > 0 && <span className="badge plus">新規 {nNew}</span>}
            {nGone > 0 && <span className="badge minus">なくなった {nGone}</span>}
            <span className="grow" />
            <button className="accent" style={{ fontSize: 13, fontWeight: 500 }} onClick={toggleAll}>
              {cands.every((c) => c.checked) ? 'すべて外す' : 'すべて選択'}
            </button>
          </div>
          {store.lastImportedAt && <div className="cap">前回の取り込み（{fmtTime(store.lastImportedAt)}）と比べた増減です。チェックした機種だけ保存します。</div>}
          <div className="list">
            {cands.map((c, i) => (
              <div key={i} className="item" style={{ gap: 10, paddingTop: 8, paddingBottom: 8 }}>
                <button onClick={() => setCands(cands.map((x, j) => (j === i ? { ...x, checked: !x.checked } : x)))} aria-label="選ぶ">
                  <Check on={c.checked} />
                </button>
                {editing === i ? (
                  <input
                    className="inline-input grow"
                    autoFocus
                    value={c.name}
                    onChange={(e) => setCands(cands.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    onBlur={() => setEditing(null)}
                    onKeyDown={(e) => e.key === 'Enter' && setEditing(null)}
                  />
                ) : (
                  <span
                    className="t grow"
                    style={c.status === 'gone' ? { textDecoration: 'line-through', color: 'var(--text-sub)' } : undefined}
                    onClick={() => setCands(cands.map((x, j) => (j === i ? { ...x, checked: !x.checked } : x)))}
                  >
                    {c.name}
                  </span>
                )}
                {c.status === 'new' && <span className="badge plus">新規</span>}
                {c.status === 'gone' && <span className="badge minus">なくなった</span>}
                <button onClick={() => setEditing(i)} aria-label="名前を直す" style={{ padding: 6 }}>
                  <Icon name="pen" size={16} color="var(--text-sub)" />
                </button>
              </div>
            ))}
          </div>
          <button className="btn primary" onClick={save} disabled={nChecked === 0}>
            選んだ{nChecked}機種を保存
          </button>
        </>
      )}
    </div>
  );
}

// ---------------- 機種・狙い目 ----------------
function Machines({ go }: { go: (n: Nav) => void }) {
  const machines = useLiveQuery(() => db.machines.orderBy('name').toArray(), []) ?? [];
  const [q, setQ] = useState('');
  const norm = (s: string) => s.toLowerCase().replace(/\s/g, '').normalize('NFKC');
  const shown = machines.filter((m) => !q || norm(m.name).includes(norm(q)));
  const addNew = async () => {
    const m = await findOrCreateMachine(q);
    go({ p: 'machine', id: m.id, from: { p: 'machines' } });
  };
  return (
    <div className="screen">
      <Back label="設定" onClick={() => go({ p: 'top' })} />
      <h1 className="h1">機種・狙い目・期待値</h1>
      <div className="search" style={{ position: 'relative' }}>
        <Icon name="search" size={18} color="var(--text-sub)" />
        <input className="field" placeholder="機種名で検索" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {shown.length > 0 && (
        <div className="list">
          {shown.map((m) => (
            <Item
              key={m.id}
              title={m.name}
              sub={m.aims.length ? m.aims.map((a) => `${a.name} ${signed(a.ev)}`).join(' ・ ') : '狙い目なし'}
              onClick={() => go({ p: 'machine', id: m.id, from: { p: 'machines' } })}
            />
          ))}
        </div>
      )}
      {q.trim() && !machines.some((m) => m.name === q.trim()) && (
        <button className="link" onClick={addNew}>
          <Icon name="plus" size={18} />「{q.trim()}」を機種として追加
        </button>
      )}
      {machines.length === 0 && !q && <div className="empty">機種は店の機種一覧の取り込みで増えます。上の検索欄に名前を入れて追加もできます。</div>}
    </div>
  );
}

function MachineEdit({ id, back }: { id: string; back: () => void }) {
  const toast = useToast();
  const machine = useLiveQuery(() => db.machines.get(id), [id]);
  const stores = useLiveQuery(async () => (await db.stores.toArray()).filter((s) => s.machineIds.includes(id)), [id]);
  const [aimSheet, setAimSheet] = useState<string | 'new' | null>(null);
  if (!machine) return <div className="screen" />;

  const rename = async (name: string) => {
    const n = name.trim();
    if (!n || n === machine.name) return;
    const dup = await db.machines.where('name').equals(n).first();
    if (dup) return showAlert(`「${n}」はもう登録されています。`);
    await db.machines.update(id, { name: n });
  };
  const deleteAim = async (aimId: string) => {
    const a = machine.aims.find((x) => x.id === aimId)!;
    const n = await db.records.where('machineId').equals(id).filter((r) => r.aimId === aimId).count();
    if (!(await askConfirm(`狙い目「${a.name}」を削除します。${n ? `この狙い目の記録${n}件は「未分類」の狙い目になります。` : ''}`, '削除する'))) return;
    await db.transaction('rw', db.machines, db.records, async () => {
      await db.records.where('machineId').equals(id).filter((r) => r.aimId === aimId).modify({ aimId: null });
      await db.machines.update(id, { aims: machine.aims.filter((x) => x.id !== aimId) });
    });
    setAimSheet(null);
  };
  const deleteMachine = async () => {
    const n = await db.records.where('machineId').equals(id).count();
    if (!(await askConfirm(`「${machine.name}」を削除します。${n ? `この機種の記録${n}件は「未分類」になります。` : ''}すべての店の機種一覧からも外れます。`, '削除する'))) return;
    await db.transaction('rw', db.machines, db.records, db.stores, async () => {
      await db.records.where('machineId').equals(id).modify({ machineId: null, aimId: null });
      await db.stores.toCollection().modify((s) => {
        s.machineIds = s.machineIds.filter((x) => x !== id);
      });
      await db.machines.delete(id);
    });
    toast('削除しました');
    back();
  };
  const editing = aimSheet && aimSheet !== 'new' ? machine.aims.find((a) => a.id === aimSheet) : undefined;

  return (
    <div className="screen">
      <Back label="戻る" onClick={back} />
      <h1 className="h1">{machine.name}</h1>
      <label>
        <div className="cap">機種名</div>
        <input className="field" defaultValue={machine.name} key={machine.name} onBlur={(e) => rename(e.target.value)} />
      </label>
      <div className="label">狙い目と1回あたりの期待値</div>
      {machine.aims.length > 0 && (
        <div className="list">
          {machine.aims.map((a) => (
            <Item key={a.id} title={a.name} right={<b className={tone(a.ev)} style={{ fontSize: 15 }}>{signed(a.ev)}円</b>} onClick={() => setAimSheet(a.id)} />
          ))}
        </div>
      )}
      <button className="link" onClick={() => setAimSheet('new')}>
        <Icon name="plus" size={18} />
        狙い目を追加
      </button>
      <div className="label">設置している店</div>
      {stores && stores.length > 0 ? (
        <div className="list">
          {stores.map((s) => (
            <div key={s.id} className="item">
              <span className="t">{s.name}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="cap">どの店の機種一覧にも入っていません。</div>
      )}
      <div className="cap">狙い目と期待値はどの店でも共通です。</div>
      <div className="spacer" />
      <button className="btn danger" onClick={deleteMachine}>
        この機種を削除
      </button>
      {aimSheet && (
        <AimSheet
          machine={machine}
          aim={editing}
          onSaved={() => setAimSheet(null)}
          onClose={() => setAimSheet(null)}
          onDelete={editing ? () => deleteAim(editing.id) : undefined}
        />
      )}
    </div>
  );
}

// ---------------- pRecord ----------------
function PRecordImport({ go }: { go: (n: Nav) => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<PRecordPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async (f: File) => {
    setFileName(f.name);
    setError('');
    setPreview(null);
    try {
      setPreview(await previewPRecord(await f.text()));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const commit = async () => {
    if (!preview) return;
    setBusy(true);
    const n = await commitPRecord(preview);
    setBusy(false);
    toast(`${n}件を取り込みました`);
    go({ p: 'top' });
  };
  const rows: [string, React.ReactNode][] = preview
    ? [
        ['件数', <b>{preview.rows.length}件</b>],
        ['期間', preview.from ? `${preview.from.replace(/-/g, '/')} 〜 ${preview.to!.replace(/-/g, '/')}` : '—'],
        ['投資の合計', <b>{num(preview.invest)}円</b>],
        ['回収の合計', <b>{num(preview.payout)}円</b>],
        ['収支の合計', <b className={tone(preview.payout - preview.invest)}>{yen(preview.payout - preview.invest)}</b>],
        ['うち機種名つき', <b>{preview.names.filter((n) => n.machine).length}件</b>],
        ['同じ内容で登録済み（飛ばす）', <b className="sub">{preview.duplicates}件</b>],
      ]
    : [];

  return (
    <div className="screen">
      <Back label="設定" onClick={() => go({ p: 'top' })} />
      <h1 className="h1">pRecord形式の読み込み</h1>
      <button className="card row" style={{ border: '1px dashed var(--border)', padding: 14, gap: 10, textAlign: 'left' }} onClick={() => fileRef.current?.click()}>
        <Icon name="file" size={22} color="var(--accent)" />
        <div className="grow">
          <div style={{ fontSize: 15, fontWeight: 500 }}>{fileName || '収支詳細CSVを選ぶ'}</div>
          <div className="cap">{fileName ? 'タップで別のファイルを選ぶ' : 'pRecordやこのアプリで書き出した「収支詳細」CSV（UTF-8）'}</div>
        </div>
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) load(f);
        }}
      />
      {error && <div className="cap minus">{error}</div>}
      {preview && (
        <>
          <div className="label">読み込む前の確認</div>
          <div className="list">
            {rows.map(([k, v]) => (
              <div key={k} className="item row between">
                <span className="t">{k}</span>
                <span style={{ fontSize: 14 }}>{v}</span>
              </div>
            ))}
          </div>
          {preview.errors.length > 0 && (
            <div className="cap warn" style={{ color: 'var(--warn)' }}>
              読めなかった行 {preview.errors.length}件: {preview.errors.slice(0, 3).join(' / ')}
              {preview.errors.length > 3 ? ' …' : ''}
            </div>
          )}
          {preview.rows.length > 0 && (
            <div className="cap">
              例: {shortDate(preview.rows[0].date)} 投資 {num(preview.rows[0].invest)} / 回収 {num(preview.rows[0].payout)}
              {preview.rows[0].memo ? ` / ${preview.rows[0].memo}` : ''}
            </div>
          )}
        </>
      )}
      <div className="cap">店舗・機種の列に名前があればその店と機種で入り、空欄なら「未分類」になります。狙い目と期待値は入らないので、あとで集計の「狙い目なし」から付けてください。同じ日付・金額・メモの記録が登録済みなら飛ばします。</div>
      <div className="spacer" />
      <button className="btn primary" disabled={!preview || preview.rows.length === 0 || busy} onClick={commit}>
        {preview ? `${preview.rows.length}件を取り込む` : '取り込む'}
      </button>
    </div>
  );
}
