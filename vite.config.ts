import { defineConfig, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

const FN_PATH = '/.netlify/functions/fetch-page';

// 開発中も Netlify Functions と同じ関数を使えるようにする
function localFunctions(): Plugin {
  let server: ViteDevServer;
  return {
    name: 'local-netlify-functions',
    configureServer(s) {
      server = s;
      s.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith(FN_PATH)) return next();
        try {
          const mod = await server.ssrLoadModule('/netlify/functions/fetch-page.mts');
          const request = new Request(`http://localhost${req.url}`, { method: req.method });
          const response: Response = await mod.default(request);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: String(e) }));
        }
      });
    },
  };
}

// 起動を速くするため、本番では React の代わりに小さな Preact を使う（書き方は同じ）
const preactAlias = {
  'react-dom/client': 'preact/compat/client',
  'react-dom': 'preact/compat',
  'react/jsx-runtime': 'preact/jsx-runtime',
  'react/jsx-dev-runtime': 'preact/jsx-dev-runtime',
  react: 'preact/compat',
};

export default defineConfig(({ mode, command }) => {
  // Artifact 版: claude.ai の中で動かす。Service Worker・サーバー関数なし、相対パスで出力
  if (mode === 'artifact') {
    return {
      base: './',
      plugins: [react()],
      resolve: {
        alias: {
          'virtual:pwa-register': fileURLToPath(new URL('./src/stubs/pwa-register.ts', import.meta.url)),
          ...preactAlias,
        },
      },
      build: { outDir: 'dist-artifact', emptyOutDir: true, assetsInlineLimit: 0 },
    };
  }
  return {
  // GitHub Pages では https://<ユーザー名>.github.io/<リポジトリ名>/ に置くので、そのパスを BASE_PATH で渡す
  base: process.env.BASE_PATH ?? '/',
  resolve: { alias: command === 'build' ? preactAlias : {} },
  plugins: [
    react(),
    localFunctions(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'パチスロ収支',
        short_name: '収支',
        description: '期待値稼働の記録',
        lang: 'ja',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0F1115',
        theme_color: '#0F1115',
        start_url: './',
        scope: './',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/\.netlify\//],
      },
      devOptions: { enabled: false },
    }),
  ],
  test: {
    environment: 'jsdom',
  },
  };
}) as never;
