import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, describe, expect, it} from 'vitest';
import {generateCsv, HEADER} from '../../../scripts/generate-bars.ts';
import {BarStore} from '../src/store.ts';

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-import-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

const data = path.join(temp, 'data');
const home = path.join(temp, 'home');
mkdirSync(data);
writeFileSync(path.join(data, 'GENCLI-M1.csv'), generateCsv({bars: 2000, seed: 3, symbol: 'GENCLI', faults: true}).text);
writeFileSync(path.join(data, 'GENTWO-M5.csv'), generateCsv({bars: 100, timeframe: 'M5', seed: 4, symbol: 'GENTWO'}).text);

/** The import command, run as `npm run import` runs it, on this test's folders. */
const run = (...files: string[]) => {
  const done = spawnSync(process.execPath, ['--import', 'tsx', 'packages/server/src/import.ts', ...files], {
    cwd: repo,
    env: {...process.env, LATTICINE_DATA: data, LATTICINE_HOME: home, LATTICINE_STORE: ''},
    encoding: 'utf8',
  });
  return {status: done.status, out: done.stdout.split('\n').filter(Boolean), error: done.stderr.trim()};
};

describe('the import command', () => {
  it('imports one named file, and says what the importer found in it', async () => {
    const {status, out} = run('GENCLI-M1.csv');
    expect(status).toBe(0);
    expect(out[0]).toBe(`store: ${path.join(home, 'store')}`);
    expect(out[1]).toMatch(/^GENCLI-M1\.csv: 2,000 M1 bars, 2020-01-06 to 2020-01-07, in \d+\.\d s$/);
    expect(out.slice(2)).toEqual([
      '  9 malformed rows dropped (line 201, 402, 603, 804, 1005, 1206, 1407, 1608, 1809)',
      '  2 of them with the date not written year first',
    ]);
    const store = new BarStore(path.join(home, 'store'));
    expect(await store.manifest('GENCLI-M1')).toMatchObject({bars: 2000, symbol: 'GENCLI'});
    expect(await store.manifest('GENTWO-M5')).toBeNull();
  });

  it('imports every file that is new or changed, and leaves the rest', () => {
    const {status, out} = run();
    expect(status).toBe(0);
    expect(out.slice(1)).toEqual(['GENCLI-M1.csv: up to date', expect.stringMatching(/^GENTWO-M5\.csv: 100 M5 bars, /)]);
    expect(run().out.slice(1)).toEqual(['GENCLI-M1.csv: up to date', 'GENTWO-M5.csv: up to date']);
  });

  it('refuses a file that is not in a data folder, and ends with a failure when a file cannot be imported', () => {
    const outside = run(path.join(temp, 'elsewhere.csv'));
    expect(outside.status).toBe(1);
    expect(outside.error).toContain('is not a bar file in a data folder');
    writeFileSync(path.join(data, 'NOTBARS.txt'), 'these are not bars\n');
    const bad = run();
    expect(bad.status).toBe(1);
    expect(bad.error).toBe('NOTBARS.txt: could not be imported: no date column in header: these are not bars');
    expect(bad.out.slice(1)).toEqual(['GENCLI-M1.csv: up to date', 'GENTWO-M5.csv: up to date']);
  });

  it('says that a file has no bar it could read, and why', () => {
    // Two rows with the date written day first, which is refused.
    writeFileSync(path.join(data, 'GENDAY-M5.csv'), `${HEADER}\nGENDAY,13/01/2020,00:00,1,2,0.5,1.5,7\nGENDAY,14/01/2020,00:05,1,2,0.5,1.5,7\n`);
    const {status, out} = run('GENDAY-M5.csv');
    expect(status).toBe(0);
    expect(out.slice(1)).toEqual([expect.stringMatching(/^GENDAY-M5\.csv: no bars could be read, in \d+\.\d s$/), '  2 malformed rows dropped (line 2, 3)', '  2 of them with the date not written year first']);
  });
});
