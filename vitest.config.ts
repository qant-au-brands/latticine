import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      // The vendored copy ships source, not a build, so it is read from src/.
      {find: /^trading-signals$/, replacement: fileURLToPath(new URL('./vendor/trading-signals/src/index.ts', import.meta.url))},
      // The charting library, for the tests that render a window: as the interface build reads it.
      {find: /^uplot$/, replacement: fileURLToPath(new URL('./vendor/uplot/dist/uPlot.esm.js', import.meta.url))},
      {find: /^uplot\//, replacement: fileURLToPath(new URL('./vendor/uplot/', import.meta.url))},
    ],
  },
  // Given as a string so esbuild does not read the vendored tsconfig.json, which extends a file
  // upstream keeps at its monorepo root and the vendored copy does not have.
  esbuild: {tsconfigRaw: JSON.stringify({compilerOptions: {target: 'es2022', useDefineForClassFields: true, jsx: 'react-jsx'}})},
  test: {
    // A .test.tsx file renders a component, and asks for a page in its first line.
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    setupFiles: ['packages/ui/test/setup.ts'],
    // Continuous integration runs these tests several times slower than a development machine,
    // and unevenly: a test that passed in 4.4 s on one run took 5.2 s on the next, past the
    // default of 5 s. A test that needs longer than this says so itself.
    testTimeout: 30_000,
  },
});
