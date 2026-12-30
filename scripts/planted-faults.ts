/**
 * Planted faults: small wrong changes to the code, each of which a named test must catch.
 *
 *   npm run faults                  every set in scripts/planted-faults/
 *   npm run faults -- simulator     the sets named
 *   npm run faults -- --part 1/3    one part of three
 *
 * A set is a JSON file: the tests to run, and a list of faults, each a file and one piece of
 * its text to replace. For each fault the file is changed, the tests are run and must fail,
 * and the file is put back byte for byte. The run ends with a failure when a fault is caught
 * by no test, when its text is no longer in the code (the code moved on and the set did not),
 * or when the tests of a set fail before anything is planted.
 *
 * In parts, the faults are dealt in turn: the first to part 1, the second to part 2, and so
 * on through every set, so the parts together are every fault once and each takes its share
 * of the long sets.
 *
 * It changes source files while it runs. Stopping it (Ctrl-C, or a signal to end it) puts the
 * file back at once and ends the test run under way.
 */
import {type ChildProcess, spawn} from 'node:child_process';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

interface Fault {
  name: string;
  /** From the repository's root. */
  file: string;
  /** Text that occurs exactly once in the file. */
  old: string;
  new: string;
  /** In place of the set's tests. */
  tests?: string[];
}

interface FaultSet {
  about: string;
  tests: string[];
  faults: Fault[];
}

interface Outcome {
  passed: boolean;
  /** The full names of the tests that failed. */
  failed: string[];
  /** What the test run printed when it failed without naming a test. */
  detail: string;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const folder = path.join(root, 'scripts', 'planted-faults');
const vitest = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');

/** The report of each run is written here, since the tests print to the standard output themselves. */
const scratch = mkdtempSync(path.join(os.tmpdir(), 'planted-faults-'));
process.on('exit', () => rmSync(scratch, {recursive: true, force: true}));

/** The test run under way. It is waited for, not run in one blocking call, so that a stop is heard while it runs. */
let running: ChildProcess | null = null;

async function runTests(tests: string[]): Promise<Outcome> {
  const reportFile = path.join(scratch, 'report.json');
  rmSync(reportFile, {force: true});
  const run = await new Promise<{status: number | null; printed: string}>(resolve => {
    const child = spawn(process.execPath, [vitest, 'run', ...tests, '--reporter=json', `--outputFile=${reportFile}`], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
    running = child;
    // Only the end of what it printed is ever shown.
    let printed = '';
    const keep = (chunk: Buffer) => (printed = (printed + chunk.toString('utf8')).slice(-20_000));
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const done = (status: number | null, more = '') => {
      running = null;
      resolve({status, printed: printed + more});
    };
    child.on('error', error => done(null, `\n${error.message}`));
    child.on('close', status => done(status));
  });
  const failed: string[] = [];
  try {
    const report = JSON.parse(readFileSync(reportFile, 'utf8')) as {testResults: {name: string; status: string; assertionResults: {fullName: string; status: string}[]}[]};
    for (const file of report.testResults) {
      const names = file.assertionResults.filter(a => a.status === 'failed').map(a => a.fullName);
      failed.push(...names);
      if (file.status === 'failed' && names.length === 0) failed.push(`${path.relative(root, file.name)} (the file did not run)`);
    }
  } catch {
    // No report: the run itself broke, which the status below still shows.
  }
  return {passed: run.status === 0, failed, detail: run.printed.trim().split('\n').slice(-12).join('\n')};
}

/** The file a fault is planted in right now, and its true bytes. */
let planted: {file: string; bytes: Buffer} | null = null;

function restore(): boolean {
  if (!planted) return true;
  const {file, bytes} = planted;
  writeFileSync(file, bytes);
  planted = null;
  return readFileSync(file).equals(bytes);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    // The file first: whatever else happens, the source is as it was.
    restore();
    running?.kill();
    process.exit(130);
  });
}

const wanted = process.argv.slice(2);
let part: {number: number; of: number} | null = null;
const at = wanted.indexOf('--part');
if (at !== -1) {
  const [, text] = wanted.splice(at, 2);
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text ?? '');
  if (!match || Number(match[1]) > Number(match[2])) {
    console.error(`--part takes a part and how many there are, such as 1/3: got ${text || 'nothing'}`);
    process.exit(1);
  }
  part = {number: Number(match[1]), of: Number(match[2])};
}
const names = readdirSync(folder)
  .filter(f => f.endsWith('.json'))
  .map(f => f.slice(0, -5))
  .sort();
for (const name of wanted) {
  if (!names.includes(name)) {
    console.error(`no set ${name}: there are ${names.join(', ')}`);
    process.exit(1);
  }
}

let caught = 0;
let problems = 0;
/** How many faults have been dealt so far, over every set of the run. */
let dealt = 0;
const clean = new Map<string, boolean>();

for (const name of wanted.length ? wanted : names) {
  const set = JSON.parse(readFileSync(path.join(folder, `${name}.json`), 'utf8')) as FaultSet;
  const faults = set.faults.filter(() => !part || dealt++ % part.of === part.number - 1);
  if (faults.length === 0) continue;
  console.log(`\n${name}: ${set.about}`);
  for (const fault of faults) {
    const tests = fault.tests ?? set.tests;
    const key = tests.join(' ');
    if (!clean.has(key)) {
      const before = await runTests(tests);
      clean.set(key, before.passed);
      if (!before.passed) {
        problems++;
        console.log(`  FAILING BEFORE ANY FAULT: ${key}\n${before.failed.map(f => `    ${f}`).join('\n') || before.detail}`);
      }
    }
    if (!clean.get(key)) continue;

    const file = path.join(root, fault.file);
    const bytes = readFileSync(file);
    const text = bytes.toString('utf8');
    const found = text.split(fault.old).length - 1;
    if (found !== 1) {
      problems++;
      console.log(`  NO LONGER APPLIES: ${fault.name}\n    its text is in ${fault.file} ${found} times, and must be there once`);
      continue;
    }
    planted = {file, bytes};
    let outcome: Outcome;
    try {
      writeFileSync(file, text.replace(fault.old, () => fault.new));
      outcome = await runTests(tests);
    } finally {
      if (!restore()) {
        console.error(`  COULD NOT PUT BACK ${fault.file}: restore it with git before going on`);
        process.exit(2);
      }
    }
    if (outcome.passed) {
      problems++;
      console.log(`  MISSED: ${fault.name}\n    no test failed in ${key}`);
    } else {
      caught++;
      const more = outcome.failed.length > 1 ? `, and ${outcome.failed.length - 1} more` : '';
      console.log(`  caught: ${fault.name}\n    by: ${outcome.failed[0] ?? 'a test run that broke'}${more}`);
    }
  }
}

console.log(`\n${part ? `Part ${part.number} of ${part.of}: ` : ''}${caught} caught, ${problems} to look at. Every file is as it was.`);
process.exit(problems ? 1 : 0);
