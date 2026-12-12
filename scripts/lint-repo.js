import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSite } from '../clients/desktop/site.cjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'test-results', '.vite', '.wrangler']);

function walkFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, out);
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

function toPosix(root, file) {
  return path.relative(root, file).replaceAll('\\', '/');
}

function stripJsComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');
}

export function checkStaticFrontendBoundary(root = DEFAULT_ROOT) {
  const wranglerPath = path.join(root, 'wrangler.jsonc');
  if (!fs.existsSync(wranglerPath)) throw new Error('Missing wrangler.jsonc');
  const wranglerRaw = stripJsComments(fs.readFileSync(wranglerPath, 'utf8'));
  const wrangler = JSON.parse(wranglerRaw);
  if (wrangler?.assets?.directory !== './dist') {
    throw new Error('wrangler.jsonc must serve static assets from ./dist');
  }
  for (const forbidden of [
    'main', 'd1_databases', 'kv_namespaces', 'r2_buckets',
    'durable_objects', 'vars', 'ai', 'queues', 'services', 'vectorize', 'hyperdrive',
  ]) {
    if (Object.hasOwn(wrangler, forbidden)) {
      throw new Error(`wrangler.jsonc must remain pure static frontend; forbidden field: ${forbidden}`);
    }
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (pkg.type !== 'module') throw new Error('package.json must keep "type": "module"');
  if (!pkg.engines?.node || !pkg.engines.node.includes('24')) {
    throw new Error('package.json must declare engines.node >=24.15.0');
  }
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const banned of ['express', 'fastify', 'koa', 'hono', 'next', 'react', 'react-dom', 'vue', 'svelte', 'redux']) {
    if (Object.hasOwn(allDeps, banned)) {
      throw new Error(`Forbidden backend/framework dependency in package.json: ${banned}`);
    }
  }

  const viteCfg = fs.readFileSync(path.join(root, 'vite.config.js'), 'utf8');
  if (!/base:\s*['"]\.\/['"]/.test(viteCfg) || !/target:\s*['"]es2020['"]/.test(viteCfg)) {
    throw new Error('vite.config.js must preserve relative base ("./") and target ("es2020")');
  }

  const gitignorePath = path.join(root, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    const gitignore = fs.readFileSync(gitignorePath, 'utf8');
    for (const entry of ['node_modules/', 'dist/', 'test-results/', '.env', '.wrangler/']) {
      if (!gitignore.includes(entry)) {
        throw new Error(`.gitignore must exclude ${entry}`);
      }
    }
  }
}

export function checkModuleBoundaries(root = DEFAULT_ROOT) {
  const srcRoot = path.join(root, 'src');
  const jsFiles = walkFiles(srcRoot).filter(f => f.endsWith('.js'));
  const importRe = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  const graph = new Map();
  const impureGlobals = ['document.', 'window.', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch(', 'XMLHttpRequest'];

  for (const file of jsFiles) {
    const rel = toPosix(root, file);
    const clean = stripJsComments(fs.readFileSync(file, 'utf8'));
    const specs = [];
    let match;
    importRe.lastIndex = 0;
    while ((match = importRe.exec(clean)) !== null) {
      specs.push(match[1] || match[2]);
    }
    const resolvedTargets = [];
    for (const spec of specs) {
      if (spec.startsWith('node:')) {
        resolvedTargets.push(spec);
        continue;
      }
      if (spec.startsWith('.')) {
        const candidate = path.resolve(path.dirname(file), spec);
        const withExt = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
          ? candidate
          : fs.existsSync(candidate + '.js') ? candidate + '.js' : candidate;
        resolvedTargets.push(toPosix(root, withExt));
      } else {
        resolvedTargets.push(spec);
      }
    }
    graph.set(rel, resolvedTargets);

    if (rel.startsWith('src/core/')) {
      for (const target of resolvedTargets) {
        if (!target.startsWith('src/core/')) {
          throw new Error(`Module boundary violation: ${rel} imports non-core module ${target}`);
        }
      }
      for (const globalToken of impureGlobals) {
        if (clean.includes(globalToken)) {
          throw new Error(`Purity violation: ${rel} references browser/storage/network global "${globalToken}"`);
        }
      }
    }

    if (rel.startsWith('src/rules/')) {
      for (const target of resolvedTargets) {
        if (!target.startsWith('src/core/') && !target.startsWith('src/rules/') && target !== 'src/ai/schemas.js') {
          throw new Error(`Module boundary violation: ${rel} imports disallowed module ${target}`);
        }
      }
      for (const globalToken of impureGlobals) {
        if (clean.includes(globalToken)) {
          throw new Error(`Purity violation: ${rel} references browser/storage/network global "${globalToken}"`);
        }
      }
    }

    if (rel.startsWith('src/storage/')) {
      for (const target of resolvedTargets) {
        if (target.startsWith('src/ui/') || target.startsWith('src/knowledge/') || target.startsWith('node:')) {
          throw new Error(`Module boundary violation: ${rel} imports disallowed module ${target}`);
        }
      }
    }

    if (rel.startsWith('src/knowledge/')) {
      for (const target of resolvedTargets) {
        if (!target.startsWith('node:') && !target.startsWith('src/knowledge/') && !target.startsWith('src/rules/')) {
          throw new Error(`Module boundary violation: ${rel} imports disallowed module ${target}`);
        }
      }
    }
  }

  // Verify transitive closure from production browser entry src/main.js
  const visited = new Set();
  const queue = ['src/main.js'];
  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);
    for (const dep of graph.get(current) || []) {
      if (dep.startsWith('node:')) {
        throw new Error(`Production browser graph (${current}) cannot import Node builtin ${dep}`);
      }
      if (dep.startsWith('src/knowledge/') || /^src\/ai\/knowledge-[^/]+\.js$/.test(dep) || dep.startsWith('experiments/') || dep.startsWith('knowledge/')) {
        throw new Error(`Production browser graph (${current}) cannot import offline/experimental module ${dep}`);
      }
      if (graph.has(dep) && !visited.has(dep)) queue.push(dep);
    }
  }
}

const SECRET_PATTERNS = [
  { name: 'API secret key (sk-...)', re: /\bsk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: 'GitHub PAT (ghp_/gho_/...)', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'GitHub fine-grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'Google API key (AIza...)', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'AWS access key (AKIA...)', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'PEM private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];
const BANNED_CREDENTIAL_FILES = /^(?:\.env(?:\..+)?|.*\.(?:p12|pfx|keystore|jks|pem|key))$/i;
const BINARY_EXTENSIONS = new Set(['.png', '.webp', '.ico', '.woff2', '.pdf', '.jpg', '.jpeg', '.gif']);

export function checkNoSecrets(root = DEFAULT_ROOT) {
  for (const file of walkFiles(root)) {
    const rel = toPosix(root, file);
    const base = path.basename(file);
    if (base.toLowerCase() !== '.env.example' && BANNED_CREDENTIAL_FILES.test(base)) {
      throw new Error(`Credential or environment file must not exist in repository: ${rel}`);
    }
    const ext = path.extname(file).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const { name, re } of SECRET_PATTERNS) {
      if (re.test(text)) {
        throw new Error(`Potential ${name} detected in ${rel}`);
      }
    }
  }
}

export function checkProtectedFiles(root = DEFAULT_ROOT) {
  const manifestPath = path.join(root, 'scripts', 'protected-manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('Missing scripts/protected-manifest.json');
  const { files } = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const [rel, spec] of Object.entries(files)) {
    const full = path.join(root, ...rel.split('/'));
    if (!fs.existsSync(full)) {
      throw new Error(`Protected file missing: ${rel}`);
    }
    const buf = fs.readFileSync(full);
    const bytes = spec.mode === 'raw'
      ? buf
      : Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== spec.sha256) {
      throw new Error(`Protected file modified without explicit user authorization: ${rel}`);
    }
  }

  for (const dirRel of ['src/core', 'src/ai/output', 'tests/regression/baseline', 'tests/regression/fixtures']) {
    const dirFull = path.join(root, ...dirRel.split('/'));
    if (!fs.existsSync(dirFull)) continue;
    for (const f of walkFiles(dirFull)) {
      const rel = toPosix(root, f);
      if (!Object.hasOwn(files, rel)) {
        throw new Error(`Unapproved new file in protected directory: ${rel}`);
      }
    }
  }
}

const PROCEDURAL_MD_RE = /^(?:docs\/)?(?:SUMMARY|NOTES|CHANGELOG|TODO|WALKTHROUGH|PROCESS_.*|NEW_.*|.*_SUMMARY|.*_NOTES|.*_CHANGELOG|.*_WALKTHROUGH)\.md$/i;
const RULE_FILE = /(?:^|\/)(?:\.(?:cursor|windsurf)rules|\.(?:cursor|windsurf|claude|codex)\/rules\/.+|\.codex\/config\.toml|[^/]+\.rules)$/i;

export function checkMarkdownHygiene(root = DEFAULT_ROOT) {
  const mdFiles = walkFiles(root).filter(f => /\.(?:md|mdc|mdx)$/i.test(f) || RULE_FILE.test(toPosix(root, f)));
  const allowlistPath = path.join(root, 'scripts', 'md-allowlist.json');
  const policy = fs.existsSync(allowlistPath) ? JSON.parse(fs.readFileSync(allowlistPath, 'utf8')) : null;
  if (policy && (!Array.isArray(policy.allowed) || (policy.rootBytes !== undefined &&
      (!Number.isSafeInteger(policy.rootBytes) || policy.rootBytes < 0)))) throw new Error('Invalid Markdown policy');
  const allowlist = new Set(policy?.allowed);
  const manifest = path.join(root, 'scripts', 'protected-manifest.json');
  if (fs.existsSync(manifest)) {
    for (const name of Object.keys(JSON.parse(fs.readFileSync(manifest, 'utf8')).files)) {
      if (name.endsWith('.md') && /^(docs\/|experiments\/phase8\/)/.test(name)) allowlist.add(name);
    }
  }

  for (const file of mdFiles) {
    const rel = toPosix(root, file);
    if (PROCEDURAL_MD_RE.test(rel)) {
      throw new Error(`Procedural summary Markdown file is forbidden: ${rel}`);
    }
    if (policy && !allowlist.has(rel)) {
      throw new Error(`Unapproved Markdown file or agent rule: ${rel}`);
    }

    const raw = fs.readFileSync(file, 'utf8');
    if (rel === 'AGENTS.md' && Buffer.byteLength(raw.replaceAll('\r\n', '\n')) > policy?.rootBytes) {
      throw new Error('AGENTS.md exceeds the instruction budget');
    }
    const withoutFences = raw.replace(/````[\s\S]*?````|```[\s\S]*?```/g, '');
    const linkRe = /!?\[[^\]]*\]\(([^)]+)\)|<img\s+[^>]*src=["']([^"']+)["']/g;
    let m;
    while ((m = linkRe.exec(withoutFences)) !== null) {
      const targetRaw = (m[1] || m[2]).trim().split(/\s+/)[0];
      if (/^(?:https?:|mailto:|#|data:)/i.test(targetRaw)) continue;
      const cleanRel = targetRaw.split('#')[0].split('?')[0];
      if (!cleanRel) continue;
      const resolved = path.resolve(path.dirname(file), cleanRel);
      if (!fs.existsSync(resolved)) {
        throw new Error(`Broken local link "${targetRaw}" in ${rel}`);
      }
    }
  }
}

export function checkStyleInvariants(root = DEFAULT_ROOT) {
  const cssFiles = ['src/styles/prototype.css', 'src/styles/site.css'];
  let combined = '';
  for (const rel of cssFiles) {
    const full = path.join(root, ...rel.split('/'));
    if (!fs.existsSync(full)) throw new Error(`Missing stylesheet: ${rel}`);
    const content = fs.readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    if (/(?:^|[;{])\s*width\s*:\s*100vw\b/m.test(content)) {
      throw new Error(`Stylesheet ${rel} uses "width: 100vw" which causes horizontal scrollbar overflow`);
    }
    combined += '\n' + content;
  }
  if (!/:root\b/.test(combined)) throw new Error('Stylesheets missing :root custom properties');
  if (!/\[data-theme=["']?dark["']?\]/.test(combined)) throw new Error('Stylesheets missing dark theme selector [data-theme="dark"]');
  for (const accent of ['ink', 'indigo', 'sand', 'cinnabar']) {
    const re = new RegExp(`\\[data-accent=["']?${accent}["']?\\]`);
    if (!re.test(combined)) throw new Error(`Stylesheets missing accent palette [data-accent="${accent}"]`);
  }
  if (!/prefers-reduced-motion:\s*reduce/.test(combined)) {
    throw new Error('Stylesheets must preserve @media (prefers-reduced-motion: reduce)');
  }
  if (!/@media\s*\([^)]*max-width/.test(combined)) {
    throw new Error('Stylesheets must preserve mobile responsive @media (max-width: ...) rules');
  }
}

export function checkAndroidVersion(gradle, previous) {
  const code = s => Number(s.match(/^\s*versionCode\s+(\d+)\s*$/m)?.[1]);
  const name = s => s.match(/^\s*versionName\s+['"]([^'"]+)['"]\s*$/m)?.[1];
  if (!(code(gradle) >= 2)) throw new Error('Android versionCode must be at least 2');
  if (previous && !(code(gradle) > code(previous) ||
      (name(gradle) === name(previous) && code(gradle) === code(previous)))) {
    throw new Error('Android versionCode must increase on a new version and cannot decrease');
  }
  return name(gradle);
}

export function checkClientContracts(root = DEFAULT_ROOT, base) {
  const siteJsonPath = path.join(root, 'clients', 'site.json');
  const site = JSON.parse(fs.readFileSync(siteJsonPath, 'utf8'));
  if (!parseSite(site)) throw new Error('clients/site.json must use HTTPS addresses without credentials, queries or fragments and schema 1');

  const desktopPkgPath = path.join(root, 'clients', 'desktop', 'package.json');
  const desktopLockPath = path.join(root, 'clients', 'desktop', 'package-lock.json');
  const androidGradlePath = path.join(root, 'clients', 'android', 'app', 'build.gradle');
  if (base && !/^[a-f0-9]{40}$/.test(base)) throw new Error('Invalid client comparison commit');
  const previous = base && !/^0+$/.test(base)
    ? execFileSync('git', ['show', `${base}:clients/android/app/build.gradle`], {cwd: root, encoding: 'utf8'})
    : null;
  const desktopPkg = JSON.parse(fs.readFileSync(desktopPkgPath, 'utf8'));
  const desktopLock = JSON.parse(fs.readFileSync(desktopLockPath, 'utf8'));
  const gradle = fs.readFileSync(androidGradlePath, 'utf8');
  if (desktopPkg.version !== desktopLock.version || desktopPkg.version !== desktopLock.packages?.['']?.version) {
    throw new Error(`Desktop client version mismatch: package.json (${desktopPkg.version}) !== package-lock.json (${desktopLock.version})`);
  }
  const androidVersion = checkAndroidVersion(gradle, previous);
  if (!androidVersion || androidVersion !== desktopPkg.version) {
    throw new Error(`Client version mismatch: desktop (${desktopPkg.version}) !== Android (${androidVersion})`);
  }
  if (!/applicationId\s+['"]cool\.eak\.liuyao['"]/.test(gradle)) {
    throw new Error('Android build.gradle must preserve applicationId "cool.eak.liuyao"');
  }
}

const LEGACY_UNWIRED_VERIFY_SCRIPTS = new Set([
  'verify-legacy-reading-browser.js',
  'verify-mapping-admission-browser.js',
  'verify-motion-browser.js',
  'verify-polish-browser.js',
  'verify-practical-browser.js',
]);

export function checkNoOrphanVerifyScripts(root = DEFAULT_ROOT) {
  const scriptsDir = path.join(root, 'scripts');
  if (!fs.existsSync(scriptsDir)) return;
  const pkgPath = path.join(root, 'package.json');
  const ymlPath = path.join(root, '.github', 'workflows', 'verify.yml');
  const pkgText = fs.existsSync(pkgPath) ? fs.readFileSync(pkgPath, 'utf8') : '';
  const ymlText = fs.existsSync(ymlPath) ? fs.readFileSync(ymlPath, 'utf8') : '';
  for (const name of fs.readdirSync(scriptsDir)) {
    if (!/^verify-.*-browser\.js$/.test(name)) continue;
    if (LEGACY_UNWIRED_VERIFY_SCRIPTS.has(name)) continue;
    if (!pkgText.includes(name) && !ymlText.includes(name)) {
      throw new Error(`Orphan browser verification script scripts/${name} is not wired into package.json or .github/workflows/verify.yml`);
    }
  }
}

export function lintRepo({ root = DEFAULT_ROOT } = {}) {
  if (!fs.existsSync(path.join(root, 'scripts', 'md-allowlist.json'))) throw new Error('Missing Markdown policy');
  checkStaticFrontendBoundary(root);
  checkModuleBoundaries(root);
  checkNoSecrets(root);
  checkProtectedFiles(root);
  checkMarkdownHygiene(root);
  checkStyleInvariants(root);
  checkClientContracts(root, process.env.CLIENT_BASE_SHA);
  checkNoOrphanVerifyScripts(root);
  return { ok: true };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    lintRepo();
    console.log('Repo lint passed: static boundary, module graph, secrets, protected baselines, markdown hygiene, CSS invariants, and client contracts verified.');
  } catch (error) {
    console.error(`Repo lint failed: ${error.message}`);
    process.exitCode = 1;
  }
}
