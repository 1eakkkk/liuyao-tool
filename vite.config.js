import { defineConfig } from 'vite';
import { pwaBuild } from './scripts/pwa-build.js';

export default defineConfig(({command,mode})=>({
  base: './',
  plugins: [pwaBuild()],
  ...((command==='build'||mode!=='test')?{define:{
    'import.meta.env.VITE_READING_JUDGMENT_POLICY':JSON.stringify(process.env.VITE_READING_JUDGMENT_POLICY??'7'),
    'import.meta.env.VITE_READING_BASIS_POLICY':JSON.stringify(process.env.VITE_READING_BASIS_POLICY??'0'),
    'import.meta.env.VITE_READING_STRICT_TRANSPORT':JSON.stringify(process.env.VITE_READING_STRICT_TRANSPORT??'1'),
  }}:{}),
  build: { target: 'es2020' },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.js'],
    env: { TZ: 'Asia/Shanghai' },
  },
}));
