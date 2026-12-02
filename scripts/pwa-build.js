import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const PWA_ICONS = Object.freeze({
  'icons/icon-192.png': 192,
  'icons/icon-512.png': 512,
  'icons/icon-maskable-512.png': 512,
  'icons/apple-touch-icon.png': 180,
});
const publicFiles = ['manifest.webmanifest', 'vendor/cannon.js', 'icons/mark.svg', ...Object.keys(PWA_ICONS)];
const workerTemplate = new URL('../src/pwa/worker.js', import.meta.url);
const marker = /<meta name="liuyao-build" content="(?:local|[a-f0-9]{64})">/;

export function pwaBuildOutput(outDir) {
  const assets = readdirSync(join(outDir, 'assets'), {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile())
    .map(entry => relative(outDir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  const entries = [...publicFiles, ...assets].sort().map(path => {
    const digest = createHash('sha256').update(readFileSync(join(outDir, path))).digest('base64');
    return {path: './' + path, integrity: 'sha256-' + digest};
  });
  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  if (!marker.test(html)) throw new Error('Missing PWA build marker in index.html');
  const template = readFileSync(workerTemplate, 'utf8');
  const version = createHash('sha256').update(template).update(html.replace(marker, '')).update(JSON.stringify(entries)).digest('hex');
  return {
    html: html.replace(marker, `<meta name="liuyao-build" content="${version}">`),
    worker: template.replace('/*__RELEASE__*/ null', JSON.stringify({version, entries})),
  };
}

export function writePwaBuild(dir) {
  const {html, worker} = pwaBuildOutput(dir);
  writeFileSync(join(dir, 'index.html'), html);
  writeFileSync(join(dir, 'sw.js'), worker);
}

export function pwaBuild() {
  return {
    name: 'liuyao-pwa',
    apply: 'build',
    writeBundle({dir}) {
      writePwaBuild(dir);
    },
  };
}
