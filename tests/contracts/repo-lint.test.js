// @vitest-environment node
import { test, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  lintRepo,
  checkStaticFrontendBoundary,
  checkModuleBoundaries,
  checkNoSecrets,
  checkProtectedFiles,
  checkMarkdownHygiene,
  checkStyleInvariants,
  checkClientContracts,
  checkAndroidVersion,
  checkNoOrphanVerifyScripts,
} from '../../scripts/lint-repo.js';
import { verifyTaskGateFreeze, FREEZE_ROOT as TASK_GATE_FREEZE_ROOT } from '../../scripts/phase8/freeze-task-gate-benchmark.js';
import { canonicalJsonBytes, rawSha256 } from '../../scripts/experiments/freeze-identity.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'liuyao-lint-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('repository passes all static boundary, module, secret, baseline, markdown, style, and client lints', () => {
  expect(lintRepo({ root: repo })).toEqual({ ok: true });
});

test('desktop client HTTPS and origin safety suite passes', () => {
  const out = execFileSync(process.execPath, ['--test', 'clients/desktop/site-check.cjs'], {
    cwd: repo,
    encoding: 'utf8',
  });
  expect(out).toContain('fail 0');
});

test('the root budget counts UTF-8 bytes, normalizes checkout line endings and covers rule discovery', () => {
  withTempDir(dir => {
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.writeFileSync(path.join(dir, 'scripts/md-allowlist.json'), JSON.stringify({ allowed: ['AGENTS.md'], rootBytes: 4 }));
    const root = path.join(dir, 'AGENTS.md');
    fs.writeFileSync(root, '卦\r\n');
    checkMarkdownHygiene(dir);
    fs.appendFileSync(root, 'x');
    expect(() => checkMarkdownHygiene(dir)).toThrow(/budget/);
    fs.rmSync(root);
    for (const name of ['.cursorrules', '.cursor/rules/client.mdc', '.cursor/rules/plain',
      '.agents/skills/demo/SKILL.md', '.codex/rules/default.rules', 'src/AGENTS.md', 'docs/design.mdx']) {
      const file = path.join(dir, name);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, '');
      expect(() => checkMarkdownHygiene(dir)).toThrow(/Unapproved/);
      fs.rmSync(file);
    }
  });
});

test('a local environment flag cannot bypass a missing frozen file', () => {
  vi.stubEnv('ALLOW_PROTECTED_EDIT', '1');
  try {
    withTempDir(dir => {
      fs.mkdirSync(path.join(dir, 'scripts'));
      fs.writeFileSync(path.join(dir, 'scripts/protected-manifest.json'), '{"files":{"baseline":{}}}');
      expect(() => checkProtectedFiles(dir)).toThrow(/Protected file missing/);
    });
  } finally { vi.unstubAllEnvs(); }
});

test('Android version changes require a larger build number', () => {
  const release = (version, code) => `versionName '${version}'\nversionCode ${code}\n`;
  const old = release('2.2.0', 3);
  expect(checkAndroidVersion(old, old)).toBe('2.2.0');
  expect(checkAndroidVersion(release('2.3.0', 4), old)).toBe('2.3.0');
  expect(() => checkAndroidVersion(release('2.3.0', 3), old)).toThrow(/increase/);
  expect(() => checkAndroidVersion(release('2.2.0', 2), old)).toThrow(/decrease/);
});

test('Phase 8B.2 task-gate freeze seal and artifacts remain intact', () => {
  const gitDirty = Boolean(
    execFileSync('git', ['diff', '--cached', '--name-only', 'HEAD', '--'], { cwd: repo, encoding: 'utf8' }).trim() ||
    execFileSync('git', ['diff', '--name-only', '--'], { cwd: repo, encoding: 'utf8' }).trim()
  );
  if (!gitDirty) {
    expect(verifyTaskGateFreeze()).toMatchObject({ status: 'verified_v2', artifact_status: 'exact_raw_bytes' });
  } else {
    const manifestBytes = fs.readFileSync(path.join(TASK_GATE_FREEZE_ROOT, 'FREEZE.v2.json'));
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    expect(manifestBytes.equals(canonicalJsonBytes(manifest))).toBe(true);
    expect(fs.readFileSync(path.join(TASK_GATE_FREEZE_ROOT, 'FREEZE.v2.sha256'), 'utf8')).toBe(`${rawSha256(manifestBytes)}\n`);
  }
});

test('linter catches secrets, credential files, broken links, procedural/unallowlisted docs, illegal imports, 100vw overflow, and client mismatches', () => {
  withTempDir(dir => {
    const fakeSecret = 'sk-' + '1234567890abcdefghijklmnop';
    fs.writeFileSync(path.join(dir, 'leak.js'), `const key = "${fakeSecret}";\n`);
    expect(() => checkNoSecrets(dir)).toThrow(/API secret key/);
    fs.rmSync(path.join(dir, 'leak.js'));

    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=1\n');
    expect(() => checkNoSecrets(dir)).toThrow(/Credential or environment file/);
    fs.rmSync(path.join(dir, '.env'));

    fs.writeFileSync(path.join(dir, 'SUMMARY.md'), '# Process notes\n');
    expect(() => checkMarkdownHygiene(dir)).toThrow(/Procedural summary Markdown/);
    fs.rmSync(path.join(dir, 'SUMMARY.md'));

    fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'scripts/md-allowlist.json'), JSON.stringify({ allowed: ['AGENTS.md'] }));
    fs.writeFileSync(path.join(dir, 'EXTRA.md'), '# Extra prose\n');
    expect(() => checkMarkdownHygiene(dir)).toThrow(/Unapproved Markdown file/);
    fs.rmSync(path.join(dir, 'EXTRA.md'));
    fs.rmSync(path.join(dir, 'scripts/md-allowlist.json'));

    fs.writeFileSync(path.join(dir, 'README.md'), 'See [missing](docs/DOES_NOT_EXIST.md)\n');
    expect(() => checkMarkdownHygiene(dir)).toThrow(/Broken local link/);
    fs.rmSync(path.join(dir, 'README.md'));

    fs.mkdirSync(path.join(dir, 'src/core'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src/storage'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src/knowledge'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src/ui'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/ui/view.js'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(dir, 'src/core/bad.js'), "import { x } from '../ui/view.js';\nexport const y = x;\n");
    fs.writeFileSync(path.join(dir, 'src/main.js'), "import './core/bad.js';\n");
    expect(() => checkModuleBoundaries(dir)).toThrow(/Module boundary violation/);

    fs.writeFileSync(path.join(dir, 'src/core/bad.js'), "export const v = localStorage.getItem('x');\n");
    expect(() => checkModuleBoundaries(dir)).toThrow(/Purity violation/);
    fs.writeFileSync(path.join(dir, 'src/core/bad.js'), 'export const a = 1;\n');

    fs.writeFileSync(path.join(dir, 'src/storage/bad-store.js'), "import { x } from '../ui/view.js';\nexport const s = x;\n");
    expect(() => checkModuleBoundaries(dir)).toThrow(/src\/storage\/bad-store\.js imports disallowed module/);
    fs.rmSync(path.join(dir, 'src/storage/bad-store.js'));

    fs.writeFileSync(path.join(dir, 'src/knowledge/bad-k.js'), "import { a } from '../core/bad.js';\nexport const k = a;\n");
    expect(() => checkModuleBoundaries(dir)).toThrow(/src\/knowledge\/bad-k\.js imports disallowed module/);
    fs.rmSync(path.join(dir, 'src/knowledge/bad-k.js'));

    fs.mkdirSync(path.join(dir, 'src/styles'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/styles/prototype.css'), ':root {} [data-theme="dark"] {} .bad { width: 100vw; }');
    fs.writeFileSync(path.join(dir, 'src/styles/site.css'), '@media (prefers-reduced-motion: reduce) {} @media (max-width: 640px) {}');
    expect(() => checkStyleInvariants(dir)).toThrow(/width: 100vw/);

    fs.writeFileSync(path.join(dir, 'wrangler.jsonc'), JSON.stringify({ name: 'liuyao', main: 'worker.js', assets: { directory: './dist' } }));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module', engines: { node: '>=24.15.0' } }));
    fs.writeFileSync(path.join(dir, 'vite.config.js'), "export default { base: './', build: { target: 'es2020' } };");
    expect(() => checkStaticFrontendBoundary(dir)).toThrow(/forbidden field: main/);

    fs.mkdirSync(path.join(dir, 'clients'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'clients/site.json'), JSON.stringify({ schema: 1, url: 'http://insecure.example.com/', fallbackUrl: null }));
    expect(() => checkClientContracts(dir)).toThrow(/must use HTTPS/);

    fs.writeFileSync(path.join(dir, 'scripts/verify-orphan-browser.js'), '// orphan\n');
    expect(() => checkNoOrphanVerifyScripts(dir)).toThrow(/Orphan browser verification script/);
    fs.rmSync(path.join(dir, 'scripts/verify-orphan-browser.js'));

    fs.writeFileSync(path.join(dir, 'src/core/bad.js'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(dir, 'scripts/protected-manifest.json'), JSON.stringify({
      version: 1,
      files: { 'src/core/bad.js': { mode: 'lf', sha256: '0'.repeat(64) } },
    }));
    expect(() => checkProtectedFiles(dir)).toThrow(/Protected file modified/);
  });
});
