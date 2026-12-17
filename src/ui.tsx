import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

const PATHS: Record<string, string> = {
  pen: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
  sliders: '<path d="M21 4h-7"/><path d="M10 4H3"/><path d="M21 12h-9"/><path d="M8 12H3"/><path d="M21 20h-5"/><path d="M12 20H3"/><path d="M14 2v4"/><path d="M8 10v4"/><path d="M16 18v4"/>',
  store: '<path d="M3 9l1-5h16l1 5"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  book: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  backspace: '<path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><path d="m18 9-6 6"/><path d="m12 9 6 6"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/><path d="M8 21h8"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  tool: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8"/><path d="M8 11h.01"/><path d="M12 11h.01"/><path d="M16 11h.01"/><path d="M8 15h.01"/><path d="M12 15h.01"/><path d="M16 15h.01"/><path d="M8 19h8"/>',
};

export function Icon({ name, size = 20, color = 'currentColor', stroke = 2 }: { name: keyof typeof PATHS | string; size?: number; color?: string; stroke?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      dangerouslySetInnerHTML={{ __html: PATHS[name] ?? '' }}
      style={{ flexShrink: 0 }}
    />
  );
}

export function Sheet({ onClose, children, tall }: { onClose: () => void; children: ReactNode; tall?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="backdrop" onClick={onClose}>
      <div className={`sheet${tall ? ' tall' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        {children}
      </div>
    </div>
  );
}

export function SheetTitle({ title, onClose, closeLabel = '閉じる' }: { title: string; onClose?: () => void; closeLabel?: string }) {
  return (
    <div className="row between">
      <div style={{ fontSize: 18, fontWeight: 700 }}>{title}</div>
      {onClose && (
        <button className="link" onClick={onClose}>
          {closeLabel}
        </button>
      )}
    </div>
  );
}

export type KeyName = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '00' | 'del';

export function Keypad({ onKey }: { onKey: (k: KeyName) => void }) {
  const keys: KeyName[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'del'];
  return (
    <div className="keypad">
      {keys.map((k) => (
        <button key={k} onClick={() => onKey(k)} aria-label={k === 'del' ? '1文字消す' : k}>
          {k === 'del' ? <Icon name="backspace" size={24} /> : k}
        </button>
      ))}
    </div>
  );
}

/** テンキーの入力を数字の文字列に反映する */
export function applyKey(cur: string, k: KeyName, maxLen = 9): string {
  if (k === 'del') return cur.slice(0, -1);
  const next = (cur === '0' ? '' : cur) + k;
  const trimmed = next.replace(/^0+(?=\d)/, '');
  return trimmed.length > maxLen ? cur : trimmed;
}

export function Back({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="back" onClick={onClick}>
      <Icon name="left" size={20} />
      {label}
    </button>
  );
}

export function Segmented<T extends string>({ items, value, onChange }: { items: readonly T[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {items.map((it) => (
        <button key={it} className={it === value ? 'on' : ''} onClick={() => onChange(it)}>
          {it}
        </button>
      ))}
    </div>
  );
}

export function Check({ on }: { on: boolean }) {
  return <span className={`check${on ? ' on' : ''}`}>{on && <Icon name="check" size={16} color="#fff" stroke={3} />}</span>;
}

// ---- toast ----
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg((cur) => (cur === m ? null : cur)), 2200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast">{msg}</div>}
    </ToastCtx.Provider>
  );
}

// ---- 確認・お知らせのダイアログ（Artifactでは confirm/alert が使えないので自前で出す） ----
type DialogReq = { message: string; ok: string; cancel?: string; danger?: boolean; resolve: (v: boolean) => void };
let pushDialog: ((d: DialogReq) => void) | null = null;

/** 「OK / やめる」を聞く。OKなら true */
export function askConfirm(message: string, ok = 'OK', danger = true): Promise<boolean> {
  return new Promise((resolve) => {
    if (!pushDialog) return resolve(window.confirm(message));
    pushDialog({ message, ok, cancel: 'やめる', danger, resolve });
  });
}

/** お知らせを出して、閉じるまで待つ */
export function showAlert(message: string): Promise<void> {
  return new Promise((resolve) => {
    if (!pushDialog) {
      window.alert(message);
      return resolve();
    }
    pushDialog({ message, ok: 'OK', resolve: () => resolve() });
  });
}

export function DialogHost() {
  const [queue, setQueue] = useState<DialogReq[]>([]);
  useEffect(() => {
    pushDialog = (d) => setQueue((q) => [...q, d]);
    return () => {
      pushDialog = null;
    };
  }, []);
  const cur = queue[0];
  if (!cur) return null;
  const close = (v: boolean) => {
    cur.resolve(v);
    setQueue((q) => q.slice(1));
  };
  return (
    <div className="backdrop" style={{ justifyContent: 'center', padding: 24, zIndex: 120 }} onClick={() => close(false)}>
      <div className="card" style={{ maxWidth: 420, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16, padding: 20 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, fontSize: 15 }}>{cur.message}</div>
        <div className="row" style={{ gap: 8 }}>
          {cur.cancel && (
            <button className="btn small grow" onClick={() => close(false)}>
              {cur.cancel}
            </button>
          )}
          <button className={`btn small grow ${cur.danger && cur.cancel ? 'danger' : 'primary'}`} autoFocus onClick={() => close(true)}>
            {cur.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
