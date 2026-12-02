// @vitest-environment node
import { test, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { PWA_ICONS, pwaBuildOutput } from '../../scripts/pwa-build.js';

test('offline manifest fingerprints actual output, including nested emitted assets and fixed public paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'liuyao-pwa-build-'));
  const files = ['index.html', 'manifest.webmanifest', 'vendor/cannon.js', 'icons/mark.svg', ...Object.keys(PWA_ICONS),
    'assets/main-actual.js', 'assets/fonts/serif-actual.woff2', 'assets/casting-coins-actual.webp'];
  const write = (name, body) => {
    const file = join(dir, name);
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, body);
  };
  const read = source => JSON.parse(/^const release = (.+);$/m.exec(source)[1]);
  try {
    files.forEach(path => write(path, path));
    const marker = '<meta name="liuyao-build" content="local">';
    write('index.html', marker);
    write('_headers', 'deployment metadata');
    const source = pwaBuildOutput(dir);
    const release = read(source.worker);
    const digest = body => 'sha256-' + createHash('sha256').update(body).digest('base64');
    expect(release.entries).toEqual(files.filter(path => path !== 'index.html').sort().map(path => ({
      path: './' + path, integrity: digest(path),
    })));
    expect(source.html).toContain(release.version);
    write('index.html', source.html);
    expect(pwaBuildOutput(dir)).toEqual(source);
    write('index.html', marker + 'new shell');
    expect(read(pwaBuildOutput(dir).worker).version).not.toBe(release.version);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
