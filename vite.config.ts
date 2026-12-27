import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
export default defineConfig({ base: './', plugins: [preact()], build: { target: 'chrome63', cssTarget: 'chrome63', modulePreload: false }, test: { include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'] } });
