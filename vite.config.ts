import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
export default defineConfig({ base: './', plugins: [preact()], build: { target: 'chrome63', cssTarget: 'chrome63', modulePreload: false }, test: { env: { VITE_TORRSERVER_URL: '', VITE_QBIT_URL: '' } /* .env.local must not change the tests */, include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'] } });
