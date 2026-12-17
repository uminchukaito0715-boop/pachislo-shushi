import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

export default defineConfig({
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, padding: 0.15, resizeOptions: { background: '#0F1115' } },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: { background: '#0F1115' } },
  },
  images: ['public/favicon.svg'],
});
