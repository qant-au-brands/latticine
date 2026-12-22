import {ESLint} from 'eslint';
import {describe, expect, it} from 'vitest';

// The linter was once not there at all, with comments in the code that switched off rules
// nobody ran. These tests hold the configuration to what it is for: each kind of mistake,
// written out, must be reported under the rule that is meant to catch it.

const eslint = new ESLint();

async function rules(code: string, file = 'packages/ui/src/Sample.tsx'): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, {filePath: file});
  return result!.messages.map(m => m.ruleId ?? (m.message.includes('Unused eslint-disable') ? 'unused disable comment' : m.message));
}

const component = (body: string) => `import {useEffect, useState} from 'react';\nexport function Sample({id}: {id: string}) {\n${body}\n  return <p>{id}</p>;\n}\n`;

describe('the linter', () => {
  it('reports an effect that reads a value its dependency list leaves out', async () => {
    expect(await rules(component('  const [, set] = useState(0);\n  useEffect(() => set(id.length), []);'))).toEqual(['react-hooks/exhaustive-deps']);
  });

  it('reports a hook called on one branch only', async () => {
    expect(await rules(component('  if (id) useState(0);\n  useEffect(() => {}, []);'))).toEqual(['react-hooks/rules-of-hooks']);
  });

  it('reports a name that is declared and never used, outside the interface too', async () => {
    expect(await rules('import {readFileSync} from "node:fs";\nexport const one = 1;\n', 'packages/core/src/sample.ts')).toEqual(['@typescript-eslint/no-unused-vars']);
    // A lone underscore says the value is not wanted.
    expect(await rules('export function count(xs: number[]) {\n  let n = 0;\n  for (const _ of xs) n++;\n  return n;\n}\n', 'packages/core/src/sample.ts')).toEqual([]);
  });

  it('reports a comment that switches a rule off where nothing would be reported', async () => {
    const code = component('  const [n] = useState(0);\n  // eslint-disable-next-line react-hooks/exhaustive-deps\n  useEffect(() => void n, [n]);');
    expect(await rules(code)).toEqual(['unused disable comment']);
  });

  it('takes a comment that is needed, and code with nothing wrong', async () => {
    const needed = component('  const [, set] = useState(0);\n  // eslint-disable-next-line react-hooks/exhaustive-deps\n  useEffect(() => set(id.length), []);');
    expect(await rules(needed)).toEqual([]);
    expect(await rules(component('  const [n, set] = useState(0);\n  useEffect(() => set(id.length), [id]);\n  void n;'))).toEqual([]);
  });

  it('leaves the vendored copies alone', async () => {
    expect(await eslint.isPathIgnored('vendor/uplot/dist/uPlot.esm.js')).toBe(true);
    expect(await eslint.isPathIgnored('vendor/trading-signals/src/index.ts')).toBe(true);
    expect(await eslint.isPathIgnored('packages/ui/src/Chart.tsx')).toBe(false);
  });
});
