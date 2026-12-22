import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterAll, describe, expect, it} from 'vitest';
import {asPublished, copyHas, type Library, project, registry, run, signals, uplot, upstream, vendored} from './vendor.ts';

// After a refresh, the review compared each vendored copy with the published package by hand:
// the commit the registry gives for the version, and the published files. The scripts now do
// it before the new copy takes the place of the old one. Each is run here against a stand-in
// upstream and a stand-in registry, both on this machine.

const temp = mkdtempSync(path.join(os.tmpdir(), 'latticine-vendor-registry-'));
afterAll(() => rmSync(temp, {recursive: true, force: true}));

describe.skipIf(process.platform === 'win32').each([['the charting library', uplot] as const, ['the indicator library', signals] as const])('a refresh of %s, compared with the published package', (_name, lib: Library) => {
  const from = upstream(temp, lib);
  const asItWas = [path.join('vendor', lib.folder, 'OLD')];
  /** A refresh of release 9.9.9 with the registry saying it was published from this commit, with these files. */
  const refresh = async (gitHead: string, files: Record<string, string>) => {
    const root = project(temp, lib);
    const published = await registry(temp, lib, gitHead, files);
    try {
      return {root, ran: await run(root, lib, from, ['9.9.9', from.good], published.url)};
    } finally {
      published.close();
    }
  };
  /** The copy before and nothing else, the cache of the test's npm aside. */
  const copyAsItWas = (root: string) => expect(vendored(root)).toEqual(asItWas);

  it('takes a release that is as published, and says how many files it compared', async () => {
    const {root, ran} = await refresh(from.good, {...asPublished(lib), 'dist/only-published.js': 'built\n'});
    expect(ran.error).toBe('');
    expect(ran.status).toBe(0);
    for (const file of lib.kept) expect(copyHas(root, lib, file), file).toBe(true);
    // A published file the copy does not hold, such as a built one, is not compared.
    expect(ran.out).toContain(`as published: ${lib.published.length} files`);
    expect(ran.out).not.toMatch(/not compared/);
  });

  it('puts aside the commit that a publish writes into the package file', async () => {
    const files = asPublished(lib);
    const stamped = JSON.stringify({...JSON.parse(files['package.json']!), gitHead: from.good}, null, 2);
    const {ran} = await refresh(from.good, {...files, 'package.json': stamped});
    expect(ran.error).toBe('');
    expect(ran.status).toBe(0);
  });

  it('stops when the package file differs in anything else', async () => {
    const files = asPublished(lib);
    const other = JSON.stringify({...JSON.parse(files['package.json']!), license: 'Other'}, null, 2);
    const {root, ran} = await refresh(from.good, {...files, 'package.json': other});
    expect(ran.status).not.toBe(0);
    expect(ran.error).toMatch(/not as published.* package\.json/);
    copyAsItWas(root);
  });

  it('stops when the registry gives another commit for the version, and names both', async () => {
    const {root, ran} = await refresh(from.changed, asPublished(lib));
    expect(ran.status).not.toBe(0);
    expect(ran.error).toContain(from.changed);
    expect(ran.error).toContain(from.good);
    copyAsItWas(root);
  });

  it('stops when a published file is not as the copy has it, and names the file', async () => {
    const {root, ran} = await refresh(from.good, {...asPublished(lib), LICENSE: 'Another licence.\n'});
    expect(ran.status).not.toBe(0);
    expect(ran.error).toMatch(/not as published.* LICENSE/);
    expect(ran.error).not.toMatch(/README/);
    copyAsItWas(root);
  });

  it('stops when the registry cannot be asked, and leaves the copy as it was', async () => {
    const root = project(temp, lib);
    const published = await registry(temp, lib, from.good, asPublished(lib));
    published.close();
    const ran = await run(root, lib, from, ['9.9.9', from.good], published.url);
    expect(ran.status).not.toBe(0);
    expect(ran.error).toMatch(/registry could not be asked/);
    copyAsItWas(root);
  });
});
