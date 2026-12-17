/**
 * 利用規約でプログラムによる取得が禁止されているサイト。
 * ここに入っているサイトは「URLから」を使わず、貼り付けだけで取り込む。
 */
export const NO_FETCH_SITES: { host: string; name: string; reason: string }[] = [
  {
    host: 'p-world.co.jp',
    name: 'P-WORLD',
    reason: '利用規約（第8条）でプログラムを用いたアクセスやデータの収集が禁止されています',
  },
];

export function noFetchSite(url: string) {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  return NO_FETCH_SITES.find((s) => host === s.host || host.endsWith(`.${s.host}`)) ?? null;
}
