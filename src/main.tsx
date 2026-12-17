import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ToastProvider, DialogHost } from './ui';
import { db } from './db';
import { IS_ARTIFACT, initRemote, subscribeSync, getSyncState, type SyncState } from './remote';
import './styles.css';

if (!IS_ARTIFACT) {
  registerSW({ immediate: true });
  // 端末のデータが勝手に消されにくくする
  navigator.storage?.persist?.().catch(() => {});
}

// 開発中の確認用
if (import.meta.env.DEV) (window as unknown as { db: typeof db }).db = db;

/** Artifact 版は claude.ai 側から記録を読み込んでから画面を出す */
function Boot() {
  const [s, setS] = useState<SyncState>(getSyncState());
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const off = subscribeSync(setS);
    const t = window.setTimeout(() => setSlow(true), 10000);
    initRemote().finally(() => window.clearTimeout(t));
    return () => {
      off();
      window.clearTimeout(t);
    };
  }, []);
  if (s.phase === 'loading') {
    return (
      <div className="empty" style={{ paddingTop: 120 }}>
        記録を読み込んでいます…
        {slow && <div className="cap">時間がかかっています。電波の状態を確かめてください。</div>}
      </div>
    );
  }
  return (
    <>
      {(s.phase === 'unavailable' || s.error) && <div className="syncbar">{s.error}</div>}
      {!s.error && s.syncing && <div className="syncbar quiet">最新の記録を読み込み中…</div>}
      <App />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      {IS_ARTIFACT ? <Boot /> : <App />}
      <DialogHost />
    </ToastProvider>
  </StrictMode>,
);
