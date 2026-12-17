/**
 * 店のページを1回だけ取ってくる小さなサーバー関数。
 * - ユーザーが「読み込む」を押したときだけ呼ばれる
 * - robots.txt で禁止されているページは取らない
 * - 社内やローカルのアドレスは取らない
 */

import { noFetchSite } from '../../src/policy.ts';

const UA ='PachisloShushiImporter/0.1 (personal use; manual one-time fetch)';
const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

function isPrivateHost(host: string) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  return false;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, headers: { 'user-agent': UA, ...(init.headers ?? {}) } });
  } finally {
    clearTimeout(t);
  }
}

/** robots.txt を見て、このパスを取ってよいか。読めなければ「禁止なし」とみなす */
export function robotsAllows(robots: string, path: string, agent = 'pachisloshushiimporter'): boolean {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[] };
  const groups: Group[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if (key === 'allow' || key === 'disallow') {
      lastWasAgent = false;
      if (!cur) continue;
      if (key === 'disallow' && val === '') continue;
      cur.rules.push({ allow: key === 'allow', path: val });
    } else {
      lastWasAgent = false;
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.includes(a)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  let best: { allow: boolean; len: number } | null = null;
  for (const g of use) {
    for (const r of g.rules) {
      const re = new RegExp(
        '^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'),
      );
      if (re.test(path)) {
        const len = r.path.length;
        if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
      }
    }
  }
  return best ? best.allow : true;
}

function decode(buf: ArrayBuffer, contentType: string | null) {
  let charset = contentType?.match(/charset=([\w-]+)/i)?.[1];
  if (!charset) {
    const head = new TextDecoder('latin1').decode(buf.slice(0, 4096));
    charset = head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
  }
  try {
    return new TextDecoder((charset ?? 'utf-8').toLowerCase()).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

export default async (req: Request) => {
  const target = new URL(req.url).searchParams.get('url');
  if (!target) return json(400, { error: 'URLがありません' });
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return json(400, { error: 'URLの形が正しくありません' });
  }
  if (!/^https?:$/.test(url.protocol)) return json(400, { error: 'http か https のURLだけ使えます' });
  if (isPrivateHost(url.hostname)) return json(400, { error: 'このアドレスは読めません' });
  const banned = noFetchSite(url.toString());
  if (banned) {
    return json(403, { error: `${banned.name}は${banned.reason}。「貼り付け」で取り込んでください。`, reason: 'terms' });
  }

  // robots.txt を確認
  try {
    const r = await fetchWithTimeout(`${url.origin}/robots.txt`);
    if (r.ok) {
      const text = await r.text();
      if (!robotsAllows(text, url.pathname + url.search)) {
        return json(403, { error: 'このページは robots.txt で自動取得が禁止されています。「貼り付け」で取り込んでください。', reason: 'robots' });
      }
    }
  } catch {
    /* robots.txt が読めないときは続ける */
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(url.toString(), { headers: { accept: 'text/html,application/xhtml+xml', 'accept-language': 'ja' } });
  } catch (e) {
    return json(502, { error: `ページを読めませんでした（${(e as Error).name === 'AbortError' ? '時間切れ' : '接続エラー'}）` });
  }
  if (!res.ok) return json(502, { error: `ページを読めませんでした（${res.status}）` });
  if (isPrivateHost(new URL(res.url).hostname) || noFetchSite(res.url)) return json(400, { error: 'このアドレスは読めません' });

  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) return json(413, { error: 'ページが大きすぎます。「貼り付け」で取り込んでください。' });
  const html = decode(buf, res.headers.get('content-type'));
  return json(200, { html, finalUrl: res.url });
};
