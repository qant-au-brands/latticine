import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterAll, describe, expect, it} from 'vitest';
import {copyHas, copyOf, project, run, signals, uplot, upstream, vendored} from './vendor.ts';

// The vendor scripts took a release tag on trust: the commit was written down afterwards and
// compared with nothing, so a tag that had moved upstream would have been taken without a word.
// The clone hid its own error, so a mistyped version stopped with no message. And the old copy
// was removed before the new one was known to be there, so a change of layout upstream left
// vendor/ empty. Each script is run here against a stand-in upstream in a temporary folder.

const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-vendor-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

describe.skipIf(process.platform === 'win32').each([['the charting library', uplot] as const, ['the indicator library', signals] as const])('a refresh of %s', (_name, lib) => {
  const from = upstream(temp, lib);
  /** A stopped refresh leaves the copy before, and nothing beside it. */
  const asItWas = [path.join('vendor', lib.folder, 'OLD')];

  it('takes a release whose tag is at the commit expected: what is kept and no more', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.9', from.good]);
    expect(ran.error).toBe('');
    expect(ran.status).toBe(0);
    for (const file of lib.kept) expect(copyHas(root, lib, file), file).toBe(true);
    for (const file of lib.leftOut) expect(copyHas(root, lib, file), file).toBe(false);
    // The copy before is gone, and nothing is left beside the new one.
    expect(vendored(root)).toEqual([...lib.kept, 'UPSTREAM.md'].map(f => path.join('vendor', lib.folder, f)).sort());
    expect(copyOf(root, lib, 'package.json')).toContain('"version": "9.9.9"');
    expect(ran.out).toContain(from.good);
  });

  it('writes down the tag, the commit and how to take the next release', async () => {
    const root = project(temp, lib);
    await run(root, lib, from, ['9.9.9', from.good]);
    const note = copyOf(root, lib, 'UPSTREAM.md');
    expect(note).toContain(lib.tag('9.9.9'));
    expect(note).toContain(from.good);
    expect(note).toContain(lib.script + ' <version> <commit>');
  });

  it('says so when the copy was not compared with the published package', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.9', from.good]);
    expect(ran.out).toMatch(/not compared with the published package/);
  });

  it('stops when the tag is not at the commit expected, and leaves the copy as it was', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.9', from.changed]);
    expect(ran.status).not.toBe(0);
    // Both are named: where the tag is, and where it was expected.
    expect(ran.error).toContain(from.good);
    expect(ran.error).toContain(from.changed);
    expect(vendored(root)).toEqual(asItWas);
  });

  it('stops when there is no such tag, with what git says of it', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.99', from.good]);
    expect(ran.status).not.toBe(0);
    expect(ran.error).toMatch(/fatal:/);
    expect(ran.error).toContain(lib.tag('9.9.99') + ' could not be fetched');
    expect(vendored(root)).toEqual(asItWas);
  });

  it('stops when the layout upstream has changed, names what is missing, and leaves the copy as it was', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.11', from.changed]);
    expect(ran.status).not.toBe(0);
    expect(ran.error).toContain(`has no ${lib.gone}:`);
    expect(ran.error).toMatch(/layout has changed/);
    expect(vendored(root)).toEqual(asItWas);
  });

  it('stops when a release has no licence, and leaves the copy as it was', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.10', from.bare]);
    expect(ran.status).not.toBe(0);
    expect(ran.error).toContain('has no LICENSE:');
    expect(vendored(root)).toEqual(asItWas);
  });

  it('stops without the commit expected: a tag is not taken on trust', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.9']);
    expect(ran.status).not.toBe(0);
    // The usage and nothing before it: no commit was given, so there is none to find fault with.
    expect(ran.error).toMatch(/^usage: .* <version> <commit>/);
    expect(vendored(root)).toEqual(asItWas);
  });

  it('stops when the commit is not written in full', async () => {
    const root = project(temp, lib);
    const ran = await run(root, lib, from, ['9.9.9', from.good.slice(0, 12)]);
    expect(ran.status).not.toBe(0);
    expect(ran.error).toMatch(/all 40 characters/);
    expect(vendored(root)).toEqual(asItWas);
  });

  it('takes a release into a project that had no copy before', async () => {
    const root = project(temp, lib);
    rmSync(path.join(root, 'vendor'), {recursive: true});
    const ran = await run(root, lib, from, ['9.9.9', from.good]);
    expect(ran.status).toBe(0);
    for (const file of lib.kept) expect(copyHas(root, lib, file), file).toBe(true);
  });
});
