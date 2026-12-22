import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// What the tests of the vendor scripts stand on: a stand-in for an upstream repository, made in a
// temporary folder, a stand-in for the package registry, and a copy of the scripts in a folder of
// their own, so that no test reaches the network or the real vendor/ folder.

const repo = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

/** One vendored library, and what a release of it looks like upstream. */
export interface Library {
  /** The script that refreshes it. */
  script: string;
  /** Its folder under vendor/. */
  folder: string;
  /** Its name in the registry. */
  package: string;
  /** The upstream repository the script names. */
  url: string;
  /** The tag of a version. */
  tag(version: string): string;
  /** Where the kept files sit in upstream: '' for its root. */
  within: string;
  /** Every file of a release, by its path in upstream. */
  release: Record<string, string>;
  /** The files of a release that the copy keeps, by their path in the copy. */
  kept: string[];
  /** Files of upstream that the copy leaves out, by where they would be in the copy. */
  leftOut: string[];
  /** The files of the copy that the registry also publishes. */
  published: string[];
  /** The part of upstream that the release with a changed layout no longer has. */
  gone: string;
  /** The licence, by its path in upstream. */
  licence: string;
}

const pkg = (name: string, version: string) => JSON.stringify({name, version, license: 'MIT'}, null, 2) + '\n';

export const uplot: Library = {
  script: 'vendor-uplot.sh',
  folder: 'uplot',
  package: 'uplot',
  url: 'https://github.com/leeoniya/uPlot.git',
  tag: version => version,
  within: '',
  release: {
    'package.json': pkg('uplot', '9.9.9'),
    'README.md': 'A stand-in for a charting library.\n',
    LICENSE: 'MIT, the authors of the stand-in.\n',
    'dist/uPlot.esm.js': 'export default 1;\n',
    'src/uPlot.js': 'export default 1;\n',
    'demos/demo.html': '<p>a demo</p>\n',
  },
  kept: ['package.json', 'README.md', 'LICENSE', 'dist/uPlot.esm.js', 'src/uPlot.js'],
  leftOut: ['demos'],
  published: ['package.json', 'README.md', 'LICENSE', 'dist/uPlot.esm.js'],
  gone: 'src',
  licence: 'LICENSE',
};

export const signals: Library = {
  script: 'vendor-trading-signals.sh',
  folder: 'trading-signals',
  package: 'trading-signals',
  url: 'https://github.com/bennycode/trading-signals.git',
  tag: version => `trading-signals@${version}`,
  within: 'packages/trading-signals',
  release: {
    'README.md': 'The monorepo.\n',
    'packages/trading-signals/package.json': pkg('trading-signals', '9.9.9'),
    'packages/trading-signals/README.md': 'A stand-in for an indicator library.\n',
    'packages/trading-signals/LICENSE': 'MIT, the authors of the stand-in.\n',
    'packages/trading-signals/CLAUDE.md': 'Notes for a coding agent.\n',
    'packages/trading-signals/src/index.ts': 'export const one = 1;\n',
  },
  kept: ['package.json', 'README.md', 'LICENSE', 'src/index.ts'],
  leftOut: ['CLAUDE.md'],
  published: ['package.json', 'README.md', 'LICENSE'],
  gone: 'packages/trading-signals',
  licence: 'packages/trading-signals/LICENSE',
};

/** git, on its own: nothing of the settings of whoever runs the tests. */
const gitEnv = {...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'};
function git(cwd: string, ...args: string[]): string {
  const done = spawnSync('git', ['-c', 'user.name=Stand In', '-c', 'user.email=stand-in@example.invalid', '-c', 'commit.gpgsign=false', ...args], {cwd, env: gitEnv, encoding: 'utf8'});
  if (done.status !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr}`);
  return done.stdout.trim();
}

function write(root: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    writeFileSync(path.join(root, file), text);
  }
}

export interface Upstream {
  dir: string;
  /** The commit of release 9.9.9, which is laid out as the script expects. */
  good: string;
  /** The commit of release 9.9.10, which has no licence. */
  bare: string;
  /** The commit of release 9.9.11, whose layout has changed. */
  changed: string;
}

/**
 * A stand-in for the upstream of a library: release 9.9.9 as the script expects it, 9.9.10
 * with no licence, and 9.9.11 with a part of it moved.
 */
export function upstream(temp: string, lib: Library): Upstream {
  const dir = mkdtempSync(path.join(temp, `${lib.folder}-upstream-`));
  git(dir, 'init', '--quiet', '--initial-branch=main');
  write(dir, lib.release);
  git(dir, 'add', '.');
  git(dir, 'commit', '--quiet', '-m', 'release 9.9.9');
  git(dir, 'tag', lib.tag('9.9.9'));
  const good = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'rm', '--quiet', lib.licence);
  git(dir, 'commit', '--quiet', '-m', 'release 9.9.10');
  git(dir, 'tag', lib.tag('9.9.10'));
  const bare = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'checkout', '--quiet', good, '--', lib.licence);
  git(dir, 'mv', lib.gone, `${lib.gone}-moved`);
  git(dir, 'commit', '--quiet', '-m', 'release 9.9.11');
  git(dir, 'tag', lib.tag('9.9.11'));
  return {dir, good, bare, changed: git(dir, 'rev-parse', 'HEAD')};
}

/** A folder with the scripts in it and a copy of the library from before, which a refresh that stops must leave alone. */
export function project(temp: string, lib: Library): string {
  const root = mkdtempSync(path.join(temp, `${lib.folder}-project-`));
  mkdirSync(path.join(root, 'scripts'));
  for (const file of readdirSync(path.join(repo, 'scripts')).filter(f => f.startsWith('vendor-'))) copyFileSync(path.join(repo, 'scripts', file), path.join(root, 'scripts', file));
  write(root, {[`vendor/${lib.folder}/OLD`]: 'the copy before\n'});
  return root;
}

/**
 * What vendor/ holds, as paths, a folder with nothing in it among them: a refresh that stopped
 * leaves the copy before and nothing else.
 */
export function vendored(root: string): string[] {
  const walk = (dir: string): string[] => {
    const entries = readdirSync(path.join(root, dir), {withFileTypes: true});
    if (entries.length === 0) return [dir + path.sep];
    return entries.flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  };
  return walk('vendor').sort();
}

export const copyHas = (root: string, lib: Library, file: string) => existsSync(path.join(root, 'vendor', lib.folder, file));
export const copyOf = (root: string, lib: Library, file: string) => readFileSync(path.join(root, 'vendor', lib.folder, file), 'utf8');

export interface Ran {
  status: number | null;
  out: string;
  error: string;
}

/**
 * The script of a library, run in a project with git sent to the stand-in upstream in place of the
 * real one. The registry is left out unless one is given.
 */
export function run(root: string, lib: Library, from: Upstream, args: string[], registryUrl?: string): Promise<Ran> {
  const env: NodeJS.ProcessEnv = {
    ...gitEnv,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.file://${from.dir}.insteadOf`,
    GIT_CONFIG_VALUE_0: lib.url,
  };
  if (registryUrl === undefined) env.VENDOR_SKIP_REGISTRY = '1';
  else {
    delete env.VENDOR_SKIP_REGISTRY;
    // npm on its own too: this registry, no retries, and a cache and settings file of the test's.
    Object.assign(env, {
      npm_config_registry: registryUrl,
      npm_config_fetch_retries: '0',
      npm_config_cache: path.join(root, 'npm-cache'),
      npm_config_userconfig: path.join(root, 'npmrc'),
      npm_config_update_notifier: 'false',
    });
  }
  return new Promise(resolve => {
    const child = spawn('bash', [path.join(root, 'scripts', lib.script), ...args], {cwd: root, env});
    let out = '';
    let error = '';
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (error += d));
    child.on('close', status => resolve({status, out, error}));
  });
}

/**
 * A stand-in for the package registry, with one version of a library published: the commit it
 * says the version was published from, and the files of the package.
 */
export async function registry(temp: string, lib: Library, gitHead: string, files: Record<string, string>): Promise<{url: string; close(): void}> {
  const dir = mkdtempSync(path.join(temp, `${lib.folder}-registry-`));
  write(path.join(dir, 'package'), files);
  const packed = spawnSync('tar', ['-czf', 'package.tgz', 'package'], {cwd: dir});
  if (packed.status !== 0) throw new Error(String(packed.stderr));
  const tarball = readFileSync(path.join(dir, 'package.tgz'));
  rmSync(path.join(dir, 'package'), {recursive: true});
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (req.url?.endsWith('.tgz')) return res.writeHead(200, {'content-type': 'application/octet-stream'}).end(tarball);
    if (decodeURIComponent(req.url ?? '').split('?')[0] !== `/${lib.package}`) return res.writeHead(404).end('{}');
    const version = {
      name: lib.package,
      version: '9.9.9',
      gitHead,
      dist: {tarball: `${base}/${lib.package}/-/${lib.package}-9.9.9.tgz`, integrity: `sha512-${createHash('sha512').update(tarball).digest('base64')}`},
    };
    res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({name: lib.package, 'dist-tags': {latest: '9.9.9'}, versions: {'9.9.9': version}}));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  return {url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => server.close()};
}

/** The files of a release that the registry publishes, as they are in the release. */
export function asPublished(lib: Library): Record<string, string> {
  return Object.fromEntries(lib.published.map(file => [file, lib.release[lib.within ? `${lib.within}/${file}` : file]!]));
}
