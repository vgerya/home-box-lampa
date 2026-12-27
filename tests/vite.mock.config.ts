import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'path';
const root = resolve(__dirname, '..');
export default defineConfig({ root, base: './', cacheDir: resolve(root, 'node_modules/.vite-mock'), plugins: [preact()], server: { port: 5199, strictPort: true, host: '127.0.0.1' }, preview: { port: 5199, host: '127.0.0.1' }, build: { target: 'chrome63', cssTarget: 'chrome63', outDir: '/tmp/hb-mock', emptyOutDir: true, modulePreload: false, rollupOptions: { input: resolve(__dirname, 'mock.html') } } });
