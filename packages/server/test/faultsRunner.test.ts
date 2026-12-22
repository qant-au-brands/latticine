import {type ChildProcess, spawn} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it} from 'vitest';

// The planted-fault runner changes source files while it runs. These tests run a copy of it in
// a project of their own, where the test run is a stand-in that never ends, and stop it there.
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

function project(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'latticine-faults-'));
  made.push(dir);
  mkdirSync(path.join(dir, 'scripts/planted-faults'), {recursive: true});
  mkdirSync(path.join(dir, 'node_modules/vitest'), {recursive: true});
  copyFileSync(path.join(repo, 'scripts/planted-faults.ts'), path.join(dir, 'scripts/planted-faults.ts'));
  writeFileSync(path.join(dir, 'scripts/planted-faults/slow.json'), JSON.stringify({about: 'A run that does not end.', tests: ['slow.test.ts'], faults: [{name: 'the text is changed', file: 'target.txt', old: 'true', new: 'planted'}]}));
  writeFileSync(path.join(dir, 'node_modules/vitest/vitest.mjs'), STAND_IN);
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
