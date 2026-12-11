import { build } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { PWA_ICONS, pwaBuildOutput } from './pwa-build.js';
import { lintRepo } from './lint-repo.js';

lintRepo();

// Inspect actual bundled modules, not text matches in minified code.
await build({ plugins: [{
  name: 'stable-release-boundary',
  generateBundle(_options, bundle) {
    for (const item of Object.values(bundle)) {
      if (item.type !== 'chunk') continue;
      for (const id of Object.keys(item.modules)) {
        assert(!/\/(src\/knowledge|experiments|knowledge)\//.test(id.replaceAll('\\', '/')),
          `Unapproved knowledge module in stable release: ${id}`);
        assert(!/\/src\/ai\/knowledge-[^/]+\.js/.test(id.replaceAll('\\', '/')),
          `Unapproved knowledge AI input in stable release: ${id}`);
        if (/\/src\/ai\/output\//.test(id.replaceAll('\\', '/'))) {
          assert(/\/(client|completion|context|contract|evidence-presentation|parse|prompt|session|sse|view|selection|relation-reference|background-view|basis-scope|perspective|strict-transport|mapping-admission|plan-admission|availability|practical)\.js$/.test(id), `Unreviewed output module: ${id}`);
        }
      }
    }
  },
}] });
const files = fs.readdirSync('dist', { recursive: true }).filter(name => fs.statSync(path.join('dist', name)).isFile()).sort();
const allowed = /^(index\.html|_headers|vendor\/cannon\.js|assets\/[^/]+\.(js|css)|assets\/casting-coins-[\w-]+\.webp|assets\/Noto(?:Sans|Serif)SC(?:UI)?-[\w-]+\.woff2|fonts\/Noto(?:Sans|Serif)SC-OFL\.txt|sw\.js|manifest\.webmanifest|icons\/mark\.svg)$/;
const artifacts = files.map(name => {
  const relative = name.replaceAll('\\', '/');
  const wechatVerification = relative === 'ba177d4316cecba0822c132fdf64041b.txt';
  assert(allowed.test(relative) || Object.hasOwn(PWA_ICONS, relative) || wechatVerification, `Unexpected release asset: ${relative}`);
  const bytes = fs.readFileSync(path.join('dist', name));
  return { path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
});
for (const required of ['index.html', '_headers', 'vendor/cannon.js', 'sw.js', 'manifest.webmanifest', 'icons/mark.svg', ...Object.keys(PWA_ICONS)]) {
  assert(artifacts.some(item => item.path === required), `Missing ${required}`);
}
const manifest = JSON.parse(fs.readFileSync('dist/manifest.webmanifest', 'utf8'));
assert.deepEqual([manifest.name, manifest.short_name, manifest.id, manifest.start_url, manifest.scope, manifest.display],
  ['一念六爻', '一念六爻', '/', '/', '/', 'standalone']);
assert.deepEqual(manifest.icons.map(({src, sizes, purpose}) => [src, sizes, purpose]), [
  ['icons/icon-192.png', '192x192', 'any'], ['icons/icon-512.png', '512x512', 'any'],
  ['icons/icon-maskable-512.png', '512x512', 'maskable'],
]);
for (const [file, expected] of Object.entries(PWA_ICONS)) {
  const {width, height, data} = PNG.sync.read(fs.readFileSync(path.join('dist', file)));
  assert.deepEqual([width, height], [expected, expected], file);
  if (file.includes('maskable') || file.includes('apple-touch')) {
    assert([data[3], data[width * 4 - 1], data.at(-1)].every(alpha => alpha === 255), `${file} must fill the corners`);
  }
}
const pwa = pwaBuildOutput('dist');
assert.equal(fs.readFileSync('dist/sw.js', 'utf8'), pwa.worker, 'Worker must describe this exact dist');
assert.equal(fs.readFileSync('dist/index.html', 'utf8'), pwa.html, 'Offline HTML must carry the matching release marker');
const inlineScripts = [...pwa.html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs))
  .map(([, , body]) => body);
assert.equal(inlineScripts.length, 1, 'Expected exactly one inline bootstrap script');
assert(!/[\r\n]/.test(inlineScripts[0]), 'Inline bootstrap script must be single-line to keep CSP hash stable across CRLF/LF');
const expectedCspHash = `'sha256-${createHash('sha256').update(inlineScripts[0], 'utf8').digest('base64')}'`;
const headersText = fs.readFileSync('dist/_headers', 'utf8');
assert(headersText.includes(expectedCspHash), `dist/_headers CSP missing inline script hash ${expectedCspHash}`);
assert(headersText.includes("connect-src 'self' blob: https:"), 'dist/_headers CSP must allow blob: and https: in connect-src');
const mainJs = artifacts.filter(item => /^assets\/index-[^/]+\.js$/.test(item.path));
assert.equal(mainJs.length, 1, 'Expected single main index JS bundle');
assert(mainJs[0].bytes < 290_000, `Main JS bundle unexpectedly large: ${mainJs[0].bytes} bytes`);
fs.mkdirSync('test-results', { recursive: true });
fs.writeFileSync('test-results/release-manifest.json', JSON.stringify({
  createdAt: new Date().toISOString(),
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  workingTreeDirty: !!execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(),
  mode: 'unified-streaming-prose-silent-fact-check-legacy-history-no-corpus-import', artifacts,
}, null, 2) + '\n');
console.log(`Stable release boundary passed; ${artifacts.length} assets recorded in test-results/release-manifest.json`);
