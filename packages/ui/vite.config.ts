import {fileURLToPath} from 'node:url';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: [
      // The vendored copy ships source, not a build, so it is read from src/.
      {find: /^trading-signals$/, replacement: fileURLToPath(new URL('../../vendor/trading-signals/src/index.ts', import.meta.url))},
      // uPlot is read straight from its vendored build. It is not an npm dependency: a file:
      // link would install its own build tools as well.
      {find: /^uplot$/, replacement: fileURLToPath(new URL('../../vendor/uplot/dist/uPlot.esm.js', import.meta.url))},
      {find: /^uplot\//, replacement: fileURLToPath(new URL('../../vendor/uplot/', import.meta.url))},
    ],
  },
  // Given as a string so esbuild does not read the vendored tsconfig.json, which extends a file
  // upstream keeps at its monorepo root and the vendored copy does not have.
  esbuild: {tsconfigRaw: JSON.stringify({compilerOptions: {target: 'es2022', useDefineForClassFields: true, jsx: 'react-jsx'}})},
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
