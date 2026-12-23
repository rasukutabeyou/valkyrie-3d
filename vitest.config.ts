import { defineConfig } from 'vitest/config';

// 空中戦の自動対戦は1件に数秒かかる
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 60_000 } });
