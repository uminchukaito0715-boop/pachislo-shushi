// Artifact 版では Service Worker を使わないので何もしない
export function registerSW(_opts?: unknown) {
  return () => Promise.resolve();
}
