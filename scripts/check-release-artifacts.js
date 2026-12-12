import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function checkReleaseArtifacts(root = process.cwd()) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'test-results/release-manifest.json'), 'utf8'));
  assert.equal(manifest.workingTreeDirty, false, 'Release must be built from a clean checkout');
  assert.equal(manifest.sourceCommit, git('rev-parse', 'HEAD'), 'Release commit differs from HEAD');
  assert(!git('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'), 'Dirty checkout');

  assert(Array.isArray(manifest.artifacts), 'Missing release artifacts');
  const pending = new Map(manifest.artifacts.map(asset => [asset.path, asset]));
  assert.equal(pending.size, manifest.artifacts.length, 'Duplicate paths in release manifest');
  assert(pending.has('index.html'), 'Missing index.html in release manifest');
  const dist = path.join(root, 'dist');
  assert(fs.lstatSync(dist).isDirectory(), 'Expected a regular dist directory');

  function verifyDir(prefix) {
    for (const entry of fs.readdirSync(path.join(dist, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) {
        verifyDir(name + '/');
        continue;
      }
      assert(entry.isFile(), `Unexpected non-file in dist: ${name}`);
      const asset = pending.get(name);
      assert(asset, `Unexpected release asset: ${name}`);
      const bytes = fs.readFileSync(path.join(dist, name));
      assert.equal(bytes.length, asset.bytes, `Release size mismatch: ${name}`);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, `Release digest mismatch: ${name}`);
      pending.delete(name);
    }
  }

  verifyDir('');
  assert(!pending.size, `Missing release assets: ${[...pending.keys()].join(', ')}`);
  return manifest;
}

if (import.meta.main) {
  const { artifacts, sourceCommit } = checkReleaseArtifacts();
  console.log(`Verified ${artifacts.length} release assets at ${sourceCommit}`);
}
