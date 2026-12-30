import {type ChildProcess, spawn} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it} from 'vitest';

// The planted-fault runner changes source files while it runs. These tests run a copy of it in
// a project of their own, where the test run is a stand-in: one that never ends, to stop the
// runner under, and one that fails at once, to see which faults a run plants.
const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const TRUE = 'the true text\n';
const PLANTED = 'the planted text\n';

/** Stands in for the test runner: passes while the file is true, and runs on once a fault is planted. */
const STAND_IN = `import {readFileSync, writeFileSync} from 'node:fs';
const out = process.argv.find(a => a.startsWith('--outputFile=')).slice(13);
if (readFileSync('target.txt', 'utf8') === ${JSON.stringify(TRUE)}) {
  writeFileSync(out, JSON.stringify({testResults: []}));
  process.exit(0);
}
writeFileSync('started', String(process.pid));
setTimeout(() => process.exit(1), 60_000);
`;

/** Stands in for the test runner: passes while the file is true, and fails at once when a fault is planted. */
const QUICK = `import {readFileSync, writeFileSync} from 'node:fs';
const out = process.argv.find(a => a.startsWith('--outputFile=')).slice(13);
const fine = readFileSync('target.txt', 'utf8') === ${JSON.stringify(TRUE)};
writeFileSync(out, JSON.stringify({testResults: fine ? [] : [{name: 'target.test.ts', status: 'failed', assertionResults: [{fullName: 'the text is true', status: 'failed'}]}]}));
process.exit(fine ? 0 : 1);
`;

const changed = (name: string) => ({name, file: 'target.txt', old: 'true', new: 'planted'});
const SLOW = {slow: {about: 'A run that does not end.', tests: ['slow.test.ts'], faults: [changed('the text is changed')]}};
/** Ten faults in three sets of unlike sizes. */
const SETS = {
  a: {about: 'Five.', tests: ['target.test.ts'], faults: ['a1', 'a2', 'a3', 'a4', 'a5'].map(changed)},
  b: {about: 'One.', tests: ['target.test.ts'], faults: ['b1'].map(changed)},
  c: {about: 'Four.', tests: ['target.test.ts'], faults: ['c1', 'c2', 'c3', 'c4'].map(changed)},
};
const EVERY = Object.values(SETS).flatMap(set => set.faults.map(f => f.name));

const made: string[] = [];
const started: ChildProcess[] = [];
const pids: number[] = [];
afterEach(() => {
  for (const child of started.splice(0)) child.kill('SIGKILL');
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone, as it should be.
    }
  }
  for (const dir of made.splice(0)) rmSync(dir, {recursive: true, force: true});
});

function project(standIn = STAND_IN, sets: Record<string, object> = SLOW): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'latticine-faults-'));
  made.push(dir);
  mkdirSync(path.join(dir, 'scripts/planted-faults'), {recursive: true});
  mkdirSync(path.join(dir, 'node_modules/vitest'), {recursive: true});
  copyFileSync(path.join(repo, 'scripts/planted-faults.ts'), path.join(dir, 'scripts/planted-faults.ts'));
  for (const [name, set] of Object.entries(sets)) writeFileSync(path.join(dir, `scripts/planted-faults/${name}.json`), JSON.stringify(set));
  writeFileSync(path.join(dir, 'node_modules/vitest/vitest.mjs'), standIn);
  writeFileSync(path.join(dir, 'target.txt'), TRUE);
  // As the repository says of itself, so that the copy is read as the module it is.
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({type: 'module'}));
  return dir;
}

const until = async (what: () => boolean, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (what()) return true;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return what();
};
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('stopping the planted-fault runner', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)('on %s puts the file back at once, ends the test run and exits', async signal => {
    const dir = project();
    const target = path.join(dir, 'target.txt');
    const runner = spawn(process.execPath, ['--import', 'tsx', path.join(dir, 'scripts/planted-faults.ts')], {cwd: repo, stdio: 'ignore'});
    started.push(runner);
    const ended = new Promise<number | null>(resolve => runner.on('exit', code => resolve(code)));

    // The fault is planted and its test run is under way.
    expect(await until(() => existsSync(path.join(dir, 'started')), 15_000)).toBe(true);
    const testRun = Number(readFileSync(path.join(dir, 'started'), 'utf8'));
    pids.push(testRun);
    expect(readFileSync(target, 'utf8')).toBe(PLANTED);

    runner.kill(signal);
    const code = await Promise.race([ended, new Promise<string>(resolve => setTimeout(() => resolve('still running'), 5_000))]);
    expect(code).toBe(130);
    expect(readFileSync(target, 'utf8')).toBe(TRUE);
    expect(await until(() => !alive(testRun), 5_000)).toBe(true);
  }, 30_000);
});

/** Runs the copy of the runner to its end: the faults it caught, in order, and its last line. */
async function run(dir: string, ...args: string[]): Promise<{code: number | null; caught: string[]; last: string; errors: string}> {
  const runner = spawn(process.execPath, ['--import', 'tsx', path.join(dir, 'scripts/planted-faults.ts'), ...args], {cwd: repo, stdio: ['ignore', 'pipe', 'pipe']});
  started.push(runner);
  let printed = '';
  let errors = '';
  runner.stdout.on('data', (chunk: Buffer) => (printed += chunk.toString('utf8')));
  runner.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString('utf8')));
  const code = await new Promise<number | null>(resolve => runner.on('close', status => resolve(status)));
  const lines = printed.trimEnd().split('\n');
  return {code, caught: lines.filter(line => line.startsWith('  caught: ')).map(line => line.slice(10)), last: lines.at(-1) ?? '', errors};
}

describe('the planted-fault runner in parts', () => {
  it('deals every fault into one part and one only, in turn across the sets', async () => {
    const dir = project(QUICK, SETS);
    const parts = [await run(dir, '--part', '1/3'), await run(dir, '--part', '2/3'), await run(dir, '--part', '3/3')];
    // In turn through all ten and not set by set, which would give the first part five and the last two.
    expect(parts.map(part => part.caught)).toEqual([
      ['a1', 'a4', 'c1', 'c4'],
      ['a2', 'a5', 'c2'],
      ['a3', 'b1', 'c3'],
    ]);
    expect(parts.flatMap(part => part.caught).sort()).toEqual([...EVERY].sort());
    expect(parts.map(part => part.code)).toEqual([0, 0, 0]);
    expect(parts.map(part => part.last)).toEqual([
      'Part 1 of 3: 4 caught, 0 to look at. Every file is as it was.',
      'Part 2 of 3: 3 caught, 0 to look at. Every file is as it was.',
      'Part 3 of 3: 3 caught, 0 to look at. Every file is as it was.',
    ]);
    expect(readFileSync(path.join(dir, 'target.txt'), 'utf8')).toBe(TRUE);
  }, 60_000);

  it('runs every fault where no part is asked for, and deals only the sets named where some are', async () => {
    const dir = project(QUICK, SETS);
    const all = await run(dir);
    expect(all.caught).toEqual(EVERY);
    expect(all.last).toBe('10 caught, 0 to look at. Every file is as it was.');
    expect((await run(dir, 'c', '--part', '2/2', 'a')).caught).toEqual(['c2', 'c4', 'a2', 'a4']);
  }, 60_000);

  it.each(['0/3', '4/3', '1/0', 'two', ''])('refuses the part "%s" in a sentence, and plants nothing', async text => {
    const dir = project(QUICK, SETS);
    const refused = await run(dir, '--part', ...(text ? [text] : []));
    expect(refused.code).toBe(1);
    expect(refused.errors).toContain(`--part takes a part and how many there are, such as 1/3: got ${text || 'nothing'}`);
    expect(refused.caught).toEqual([]);
  }, 30_000);
});
