import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // The vendored copy ships source, not a build, so it is read from src/.
      'trading-signals': fileURLToPath(new URL('./vendor/trading-signals/src/index.ts', import.meta.url)),
    },
  },
  // Given as a string so esbuild does not read the vendored tsconfig.json, which extends a file
  // upstream keeps at its monorepo root and the vendored copy does not have.
  esbuild: {tsconfigRaw: JSON.stringify({compilerOptions: {target: 'es2022', useDefineForClassFields: true, jsx: 'react-jsx'}})},
  test: {
    // A .test.tsx file renders a component, and asks for a page in its first line.
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
  },
});
