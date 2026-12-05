const { app, BrowserWindow, Menu, shell, ipcMain, net, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { parseSite, safeUrl, candidates, sameOrigin, resolveConfig, probeSiteReachability, RELEASE_URL } = require('./site.cjs');

let mainWindow, settingsWindow, activeSite = null, generation = 0;
let saved;
const bundled = () => parseSite(JSON.parse(fs.readFileSync(app.isPackaged
  ? path.join(process.resourcesPath, 'site.json') : path.join(__dirname, '../site.json'), 'utf8')));
const prefsPath = () => path.join(app.getPath('userData'), 'client-site.json');
function readPrefs() {
  try {
    const data = JSON.parse(fs.readFileSync(prefsPath(), 'utf8'));
    return { manual: safeUrl(data.manual), config: parseSite(data.config) };
  } catch { return { manual: null, config: null }; }
}
function savePrefs() {
  try {
    const file = prefsPath(), tmp = file + '.tmp';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (error) { console.error('Failed to save client preferences:', error.message); }
}
function openExternal(url) {
  try { const target = new URL(url); if (target.protocol === 'https:' && !target.username && !target.password) void shell.openExternal(target.href).catch(console.error); }
  catch {}
}
function configureWebContents(win) {
  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (activeSite && sameOrigin(url, activeSite)) void win.loadURL(url).catch(() => {});
    else openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    if (!activeSite || !sameOrigin(url, activeSite)) { event.preventDefault(); openExternal(url); }
  });
  wc.on('will-redirect', (event, url) => {
    if (!activeSite || !sameOrigin(url, activeSite)) event.preventDefault();
  });
}
async function loadUrlWithOfflineFallback(win, url) {
  let httpErrorStatus = null;
  const onNavigate = (_event, _navUrl, httpResponseCode) => {
    if (Number.isInteger(httpResponseCode) && httpResponseCode >= 400) httpErrorStatus = httpResponseCode;
  };
  win.webContents.on('did-navigate', onNavigate);
  let timeout;
  try {
    await Promise.race([
      win.loadURL(url),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Navigation timeout')), 15000); }),
    ]);
    if (httpErrorStatus !== null) throw new Error('HTTP ' + httpErrorStatus);
  } finally {
    clearTimeout(timeout);
    win.webContents.removeListener('did-navigate', onNavigate);
  }
}

async function loadSite({ refresh = true } = {}) {
  const token = ++generation;
  activeSite = null;
  if (refresh && !saved.manual) {
    const remote = await resolveConfig(net.fetch.bind(net), AbortSignal.timeout(3200));
    if (token !== generation || !mainWindow || mainWindow.isDestroyed()) return;
    if (remote) { saved.config = remote; savePrefs(); }
  }
  const urls = candidates(saved.manual, saved.config || bundled());
  for (const url of urls) {
    if (token !== generation || mainWindow.isDestroyed()) return;
    // A manually selected website is used explicitly, never silently replaced by another origin.
    if (saved.manual && url !== saved.manual) break;
    activeSite = url;
    try {
      const probe = await probeSiteReachability(net.fetch.bind(net), url, AbortSignal.timeout(6000));
      if (token !== generation || mainWindow.isDestroyed()) return;
      if (probe.action === 'reject') throw new Error('HTTP ' + probe.status);
      await loadUrlWithOfflineFallback(mainWindow, url);
      if (token === generation) return;
    } catch {
      if (token !== generation || mainWindow.isDestroyed()) return;
      mainWindow.webContents.stop();
    }
  }
  if (token === generation && !mainWindow.isDestroyed()) {
    activeSite = null;
    await mainWindow.loadFile(path.join(__dirname, 'recovery.html')).catch(() => {});
  }
}
function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) { settingsWindow.focus(); return; }
  const win = new BrowserWindow({ width: 540, height: 370, minWidth: 400, minHeight: 300, parent: mainWindow, modal: true, title: '网站地址', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'settings-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  settingsWindow = win;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-redirect', e => e.preventDefault());
  win.on('closed', () => { if (settingsWindow === win) settingsWindow = null; });
  void win.loadFile(path.join(__dirname, 'settings.html'));
}
function trustedSettings(event) { return settingsWindow && event.sender === settingsWindow.webContents; }
ipcMain.handle('settings:get', event => trustedSettings(event) ? { manual: saved.manual, automatic: (saved.config || bundled()).url } : null);
ipcMain.handle('settings:save', (event, value) => {
  if (!trustedSettings(event)) return false;
  const manual = value === '' ? null : safeUrl(value);
  if (value !== '' && !manual) return false;
  saved.manual = manual; savePrefs();
  settingsWindow.close(); void loadSite(); return true;
});
function setMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '客户端', submenu: [
      { label: '重新连接', accelerator: 'Ctrl+R', click: () => void loadSite() },
      { label: '网站地址…', click: openSettings },
      { label: '在浏览器中打开', click: () => openExternal(activeSite || saved.manual || (saved.config || bundled()).url) },
      { label: '检查客户端更新', click: () => openExternal(RELEASE_URL) },
      { type: 'separator' }, { role: 'quit', label: '退出' },
    ] },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '视图', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
  ]));
}
function createWindow() {
  mainWindow = new BrowserWindow({ width: 1180, height: 850, minWidth: 360, minHeight: 500, title: '一念六爻', backgroundColor: '#f5f0e5',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false } });
  configureWebContents(mainWindow);
  mainWindow.on('closed', () => { generation++; mainWindow = null; });
  void loadSite();
}
app.whenReady().then(() => {
  saved = readPrefs();
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(Boolean(contents === mainWindow?.webContents && permission === 'clipboard-sanitized-write' && activeSite && sameOrigin(details.requestingUrl || contents.getURL(), activeSite))));
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin) =>
    Boolean(contents === mainWindow?.webContents && permission === 'clipboard-sanitized-write' && activeSite && sameOrigin(origin, activeSite)));
  setMenu(); createWindow();
});
app.on('window-all-closed', () => app.quit());
