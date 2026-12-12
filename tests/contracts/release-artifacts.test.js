// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkReleaseArtifacts } from '../../scripts/check-release-artifacts.js';

let root, manifest;
const file = name => path.join(root, name);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const writeManifest = () => fs.writeFileSync(file('test-results/release-manifest.json'), JSON.stringify(manifest));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'liuyao-release-'));
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) vi.stubEnv(name, undefined);
  vi.stubEnv('GIT_CONFIG_GLOBAL', file('empty-config'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  git('init', '-q');
  fs.writeFileSync(file('.gitignore'), 'dist/\ntest-results/\n');
  git('add', '.gitignore');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'core.hooksPath=.no-hooks',
    'commit', '--no-gpg-sign', '-qm', 'fixture');
  fs.mkdirSync(file('test-results'));
  fs.mkdirSync(file('dist/assets'), { recursive: true });
  const artifacts = Object.entries({ 'index.html': '<html>卦</html>', 'assets/a.js': '123' }).map(([name, text]) => {
    fs.writeFileSync(file('dist/' + name), text);
    return { path: name, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') };
  });
  manifest = { sourceCommit: git('rev-parse', 'HEAD'), workingTreeDirty: false, artifacts };
  writeManifest();
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

test('returns the checked manifest for a clean matching build', () => {
  expect(checkReleaseArtifacts(root)).toEqual(manifest);
});

test.each([
  ['stale commit', () => { manifest.sourceCommit = '0'.repeat(40); }, /differs from HEAD/],
  ['dirty build', () => { manifest.workingTreeDirty = true; }, /built from a clean checkout/],
  ['untracked source', () => fs.writeFileSync(file('new.js'), ''), /Dirty checkout/],
  ['changed source', () => fs.appendFileSync(file('.gitignore'), 'new\n'), /Dirty checkout/],
  ['staged source', () => { fs.writeFileSync(file('new.js'), ''); git('add', 'new.js'); }, /Dirty checkout/],
  ['duplicate path', () => manifest.artifacts.push(manifest.artifacts[1]), /Duplicate paths/],
  ['omitted path', () => manifest.artifacts.pop(), /Unexpected release asset: assets\/a.js/],
  ['extra file', () => fs.writeFileSync(file('dist/assets/extra.js'), ''), /Unexpected release asset: assets\/extra.js/],
  ['missing file', () => fs.unlinkSync(file('dist/assets/a.js')), /Missing release assets: assets\/a.js/],
  ['truncated file', () => fs.writeFileSync(file('dist/assets/a.js'), '12'), /size mismatch/],
  ['same-size replacement', () => fs.writeFileSync(file('dist/assets/a.js'), '321'), /digest mismatch/],
])('rejects %s', (_, change, expected) => {
  change();
  writeManifest();
  expect(() => checkReleaseArtifacts(root)).toThrow(expected);
});
