/**
 * Brings the store up to date ahead of time, so the app does not have to import a large file
 * the first time it is opened.
 *
 *   npm run import                  every bar file in the data folders that is new or changed
 *   npm run import -- <file> ...    only these, each named by its path, its file name or its id
 *
 * It reads the same folders as the app (LATTICINE_DATA, LATTICINE_HOME, LATTICINE_STORE) and
 * runs the same import, so it can be run while the app is open.
 */
import path from 'node:path';
import type {ImportReport} from '@latticine/core';
import {dataDirs, storeDir} from './config.ts';
import {sourceFiles} from './data.ts';
import {BarStore} from './store.ts';

const whole = (n: number): string => n.toLocaleString('en');
const day = (t: number | null): string => (t === null ? '' : new Date(t * 1000).toISOString().slice(0, 10));

/** What the importer dropped or counted, in words, for the kinds that are not zero. */
function findings(report: ImportReport): string[] {
  const kinds: [number, string][] = [
    [report.malformed, `malformed rows dropped${report.malformedLines.length ? ` (line ${report.malformedLines.join(', ')}${report.malformed > report.malformedLines.length ? ', ...' : ''})` : ''}`],
    [report.notYearFirst, 'of them with the date not written year first'],
    [report.placeholders, 'filler rows dropped'],
    [report.duplicates, 'bars dropped for a time already seen'],
    [report.outOfOrder, 'rows out of time order (the bars were sorted)'],
    [report.inconsistentOhlc, 'bars kept whose high or low does not hold the others'],
    [report.negativeVolume, 'bars kept with a negative volume'],
  ];
  return kinds.filter(([count]) => count > 0).map(([count, what]) => `${whole(count)} ${what}`);
}

const files = await sourceFiles(dataDirs);
const named = process.argv.slice(2);
const wanted = [];
for (const name of named) {
  const found = files.find(f => path.resolve(f.path) === path.resolve(name)) ?? files.find(f => f.name === name || f.id === name);
  if (!found) {
    console.error(`${name} is not a bar file in a data folder (${dataDirs.map(d => path.resolve(d)).join(', ')}). Set LATTICINE_DATA to the folder it is in.`);
    process.exit(1);
  }
  wanted.push(found);
}

const store = new BarStore(storeDir);
await store.clean();
console.log(`store: ${path.resolve(storeDir)}`);
let failed = 0;
for (const file of named.length > 0 ? wanted : files) {
  if (await store.current(file.id, file.path, file.bytes, file.modified)) {
    console.log(`${file.name}: up to date`);
    continue;
  }
  const started = performance.now();
  let shown = -1;
  try {
    const manifest = await store.import(file.id, file.path, (done, total) => {
      const percent = total > 0 ? Math.floor((done / total) * 100) : 100;
      // On a terminal the line is written over; in a log, one line for every tenth.
      if (process.stdout.isTTY) process.stdout.write(`\r${file.name}: ${percent}%`);
      else if (Math.floor(percent / 10) > Math.floor(shown / 10) && percent < 100) console.log(`${file.name}: ${percent}%`);
      shown = percent;
    });
    if (process.stdout.isTTY) process.stdout.write('\r');
    // A file with no bar has no timeframe of its own to name, and no dates.
    const found = manifest.bars === 0 ? 'no bars could be read' : `${whole(manifest.bars)} ${manifest.timeframe} bars, ${day(manifest.first)} to ${day(manifest.last)}`;
    console.log(`${file.name}: ${found}, in ${((performance.now() - started) / 1000).toFixed(1)} s`);
    for (const finding of findings(manifest.report)) console.log(`  ${finding}`);
  } catch (error) {
    if (process.stdout.isTTY) process.stdout.write('\r');
    console.error(`${file.name}: could not be imported: ${(error as Error).message}`);
    failed++;
  }
}
if ((named.length > 0 ? wanted : files).length === 0) console.log('no bar files (.csv or .txt) in the data folders');
process.exit(failed > 0 ? 1 : 0);
