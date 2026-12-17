import { lazy, Suspense, useState } from 'react';
import { Icon } from './ui';
import RecordScreen from './screens/RecordScreen';
// 記録画面以外は、開いたときに読み込む（起動を速くするため）
const StatsScreen = lazy(() => import('./screens/StatsScreen'));
const HistoryScreen = lazy(() => import('./screens/HistoryScreen'));
const SettingsScreen = lazy(() => import('./screens/SettingsScreen'));

const TABS = [
  { key: 'record', label: '記録', icon: 'pen' },
  { key: 'stats', label: '集計', icon: 'chart' },
  { key: 'history', label: '履歴', icon: 'list' },
  { key: 'settings', label: '設定', icon: 'sliders' },
] as const;
type Tab = (typeof TABS)[number]['key'];

export default function App() {
  const [tab, setTab] = useState<Tab>('record');
  // 同じタブをもう一度押したら最初の画面に戻す
  const [resetKey, setResetKey] = useState(0);

  return (
    <div className="app">
      {tab === 'record' && <RecordScreen key={resetKey} onOpenStats={() => setTab('stats')} />}
      <Suspense fallback={<div className="screen" />}>
        {tab === 'stats' && <StatsScreen key={resetKey} />}
        {tab === 'history' && <HistoryScreen key={resetKey} />}
        {tab === 'settings' && <SettingsScreen key={resetKey} />}
      </Suspense>
      <nav className="tabbar">
        {TABS.map((t) => (
          <button
            key={t.key}
            className={tab === t.key ? 'on' : ''}
            onClick={() => {
              if (tab === t.key) setResetKey((k) => k + 1);
              setTab(t.key);
            }}
          >
            <Icon name={t.icon} size={24} />
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
