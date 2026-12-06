'use strict';
// Proceso principal de ValleRead: ventana, acceso a archivos, vigilancia de cambios y copias de seguridad.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeImage, nativeTheme, session } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { spawn } = require('child_process');
const chokidar = require('chokidar');
const updater = require('./updater');

const TEXT_EXT = new Set(['.md', '.markdown', '.mdown', '.mkd', '.txt', '.text', '.json', '.yaml', '.yml', '.csv', '.tsv',
  '.xml', '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.cs', '.java', '.c', '.cpp', '.h',
  '.sql', '.sh', '.bat', '.cmd', '.ps1', '.ini', '.toml', '.cfg', '.conf', '.log', '.env', '.gitignore', '.rst', '.tex']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', 'bin', 'obj', 'dist', 'release', '__pycache__', '.venv', '.next', '.cache']);
const MAX_FILES = 6000;

let win = null;
let watcher = null;
const selfWrites = new Map(); // ruta -> momento de nuestra última escritura
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const versionsRoot = () => path.join(app.getPath('userData'), 'versiones');

// ---------- ajustes ----------
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (e) { return {}; }
}
function saveSettings(s) {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2), 'utf8');
  } catch (e) { /* sin ajustes guardados */ }
}

// ---------- archivos ----------
function isTextFile(name) {
  const ext = path.extname(name).toLowerCase();
  if (TEXT_EXT.has(ext)) return true;
  return ext === '' && /^(readme|license|changelog|notes?)$/i.test(name);
}

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

async function listTree(root) {
  let count = 0;
  async function walk(dir, depth) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return []; }
    const dirs = [], files = [];
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.env') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name.toLowerCase()) || depth >= 8) continue;
        dirs.push({ name: e.name, path: full, type: 'dir' });
      } else if (e.isFile() && isTextFile(e.name)) {
        if (count++ > MAX_FILES) continue;
        files.push({ name: e.name, path: full, type: 'file' });
      }
    }
    dirs.sort((a, b) => collator.compare(a.name, b.name));
    files.sort((a, b) => collator.compare(a.name, b.name));
    for (const d of dirs) d.children = await walk(d.path, depth + 1);
    return dirs.filter(d => d.children.length > 0 || depth < 2).concat(files);
  }
  return { name: path.basename(root) || root, path: root, type: 'dir', children: await walk(root, 0) };
}

function versionDirFor(file) {
  const dir = path.dirname(file);
  const h = crypto.createHash('sha1').update(dir.toLowerCase()).digest('hex').slice(0, 10);
  return path.join(versionsRoot(), path.basename(dir).replace(/[^\w\- áéíóúñÁÉÍÓÚÑ]/g, '_') + '-' + h, path.basename(file));
}

function stamp(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

// Antes de la primera escritura del día guarda una copia de cómo estaba el archivo
async function backupIfNeeded(file) {
  try {
    const st = await fsp.stat(file);
    if (st.size > 20 * 1024 * 1024) return;
    const vdir = versionDirFor(file);
    const today = stamp(new Date()).slice(0, 10);
    let list = [];
    try { list = await fsp.readdir(vdir); } catch (e) { /* sin copias */ }
    if (list.some(n => n.startsWith(today))) return;
    await fsp.mkdir(vdir, { recursive: true });
    await fsp.copyFile(file, path.join(vdir, stamp(new Date()) + path.extname(file)));
    list = (await fsp.readdir(vdir)).sort();
    while (list.length > 60) { await fsp.unlink(path.join(vdir, list.shift())).catch(() => {}); }
  } catch (e) { /* si no se puede copiar, se guarda igualmente */ }
}

async function writeText(file, text) {
  if (fs.existsSync(file)) await backupIfNeeded(file);
  selfWrites.set(path.normalize(file).toLowerCase(), Date.now());
  const tmp = file + '.valleread-tmp';
  await fsp.writeFile(tmp, text, 'utf8');
  await fsp.rename(tmp, file).catch(async () => { await fsp.writeFile(file, text, 'utf8'); await fsp.unlink(tmp).catch(() => {}); });
  selfWrites.set(path.normalize(file).toLowerCase(), Date.now());
  const st = await fsp.stat(file);
  return { mtime: st.mtimeMs };
}

function decode(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.slice(3).toString('utf8');
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  const s = buf.toString('utf8');
  // si no es UTF-8 válido, se lee como Windows-1252 (latin1 aproximado)
  if (s.includes('�')) return buf.toString('latin1');
  return s;
}

// ---------- búsqueda ----------
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function buildRe(query, opts) {
  let src = opts.regex ? query : escapeRe(query);
  if (opts.wholeWord) src = '(?<![\\p{L}\\p{N}_])' + src + '(?![\\p{L}\\p{N}_])';
  return new RegExp(src, 'gu' + (opts.caseSensitive ? '' : 'i'));
}

function collectFiles(node, out) {
  if (node.type === 'file') out.push(node.path);
  else if (node.children) for (const c of node.children) collectFiles(c, out);
  return out;
}

async function searchFiles(roots, query, opts) {
  const re = buildRe(query, opts);
  const results = [];
  let total = 0;
  for (const root of roots) {
    const files = collectFiles(await listTree(root), []);
    for (const f of files) {
      let text;
      try { text = decode(await fsp.readFile(f)); } catch (e) { continue; }
      const lines = text.split(/\r?\n/);
      const matches = [];
      for (let i = 0; i < lines.length && matches.length < 50; i++) {
        re.lastIndex = 0;
        const m = re.exec(lines[i]);
        if (m) matches.push({ line: i + 1, col: m.index, len: m[0].length, text: lines[i].slice(Math.max(0, m.index - 60), m.index + m[0].length + 80), offset: Math.max(0, m.index - 60) });
      }
      if (matches.length) { results.push({ path: f, root, matches }); total += matches.length; }
      if (total > 2000) return results;
    }
  }
  return results;
}

async function replaceInFiles(files, query, replacement, opts) {
  const re = buildRe(query, opts);
  let count = 0, changed = 0;
  for (const f of files) {
    let text;
    try { text = decode(await fsp.readFile(f)); } catch (e) { continue; }
    let n = 0;
    const out = text.replace(re, (...a) => { n++; return opts.regex ? a[0].replace(new RegExp(re.source, re.flags.replace('g', '')), replacement) : replacement; });
    if (n > 0) { await writeText(f, out); count += n; changed++; }
  }
  return { count, changed };
}

// ---------- vigilancia ----------
function watchRoots(roots) {
  if (watcher) { watcher.close().catch(() => {}); watcher = null; }
  if (!roots || roots.length === 0) return;
  watcher = chokidar.watch(roots, {
    ignoreInitial: true,
    ignored: p => { const b = path.basename(p); return (b.startsWith('.') && b !== '.env') || SKIP_DIRS.has(b.toLowerCase()) || b.endsWith('.valleread-tmp'); },
    awaitWriteFinish: { stabilityThreshold: 250, pollInterval: 80 },
    depth: 8
  });
  const send = (kind, p) => {
    const key = path.normalize(p).toLowerCase();
    const t = selfWrites.get(key);
    if (kind === 'change' && t && Date.now() - t < 2500) return;
    if (win && !win.isDestroyed()) win.webContents.send('fs:changed', { kind, path: p });
  };
  watcher.on('add', p => send('add', p)).on('change', p => send('change', p)).on('unlink', p => send('unlink', p))
    .on('addDir', p => send('addDir', p)).on('unlinkDir', p => send('unlinkDir', p)).on('error', () => {});
}

// ---------- ventana ----------
function fileFromArgs(argv) {
  for (const a of argv.slice(1)) {
    if (a.startsWith('-') || a.endsWith('.exe') || a === '.') continue;
    try { if (fs.existsSync(a)) return path.resolve(a); } catch (e) { /* no es ruta */ }
  }
  return null;
}

function createWindow() {
  const s = loadSettings();
  const b = s.window || {};
  nativeTheme.themeSource = s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system';
  win = new BrowserWindow({
    width: b.width || 1280, height: b.height || 840, x: b.x, y: b.y,
    minWidth: 720, minHeight: 480,
    title: 'ValleRead',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d21' : '#f6f5f2',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true
    }
  });
  if (b.maximized) win.maximize();
  win.setMenu(null);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => { win.show(); if (TEST) runTest(); else if (TEST_UPDATE) runUpdateTest(); });

  try { session.defaultSession.setSpellCheckerLanguages(['es-ES']); } catch (e) { /* Windows usa su corrector */ }

  win.webContents.on('context-menu', (e, p) => {
    const items = [];
    if (p.misspelledWord) {
      for (const s2 of p.dictionarySuggestions.slice(0, 6)) items.push({ label: s2, click: () => win.webContents.replaceMisspelling(s2) });
      if (p.dictionarySuggestions.length === 0) items.push({ label: 'Sin sugerencias', enabled: false });
      items.push({ label: 'Añadir al diccionario', click: () => win.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      items.push({ type: 'separator' });
    }
    if (p.isEditable && p.formControlType === 'none' && editorInfo.markdown) {
      items.push({ label: 'Resaltar', submenu: highlightMenu() });
      items.push({ type: 'separator' });
    }
    if (p.isEditable) {
      items.push({ label: 'Cortar', role: 'cut', enabled: p.editFlags.canCut });
      items.push({ label: 'Copiar', role: 'copy', enabled: p.editFlags.canCopy });
      items.push({ label: 'Pegar', role: 'paste', enabled: p.editFlags.canPaste });
      items.push({ type: 'separator' });
      items.push({ label: 'Seleccionar todo', role: 'selectAll' });
    } else if (p.selectionText) {
      items.push({ label: 'Copiar', role: 'copy' });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.webContents.on('will-navigate', (e, url) => { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i' && process.env.VALLEREAD_DEV) win.webContents.toggleDevTools();
  });

  let closing = false;
  win.on('close', e => {
    if (closing) return;
    e.preventDefault();
    win.webContents.send('app:before-close');
    setTimeout(() => { if (!closing) { closing = true; win.close(); } }, 4000);
  });
  ipcMain.removeAllListeners('app:can-close');
  ipcMain.on('app:can-close', () => {
    const st = loadSettings();
    st.window = Object.assign(win.getNormalBounds(), { maximized: win.isMaximized() });
    saveSettings(st);
    closing = true;
    win.close();
  });
}

// ---------- resaltado (menú del clic derecho) ----------
let editorInfo = { markdown: false, color: 'amarillo' };
ipcMain.on('editor:info', (e, info) => { editorInfo = Object.assign(editorInfo, info); });

const HL_COLORS = [
  ['amarillo', 'Amarillo', [0xff, 0xe0, 0x4d]], ['verde', 'Verde', [0x6c, 0xc9, 0x5a]], ['azul', 'Azul', [0x5a, 0x9c, 0xf0]],
  ['rojo', 'Rojo', [0xef, 0x6b, 0x60]], ['morado', 'Morado', [0xa9, 0x7b, 0xe8]]
];
const swatches = {};
function swatch(rgb) {
  const key = rgb.join(',');
  if (swatches[key]) return swatches[key];
  const n = 16, buf = Buffer.alloc(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    const inside = x >= 2 && x < 14 && y >= 2 && y < 14;
    const edge = inside && (x === 2 || x === 13 || y === 2 || y === 13);
    const c = edge ? rgb.map(v => Math.round(v * 0.7)) : rgb;
    buf[i] = c[2]; buf[i + 1] = c[1]; buf[i + 2] = c[0]; buf[i + 3] = inside ? 255 : 0;   // BGRA
  }
  return (swatches[key] = nativeImage.createFromBitmap(buf, { width: n, height: n }));
}
function highlightMenu() {
  const send = c => { if (win && !win.isDestroyed()) win.webContents.send('edit:highlight', c); };
  const items = HL_COLORS.map(([id, label, rgb]) => ({
    label, icon: swatch(rgb), click: () => send(id),
    accelerator: id === editorInfo.color ? 'CmdOrCtrl+Shift+H' : undefined, registerAccelerator: false
  }));
  items.push({ type: 'separator' });
  items.push({ label: 'Quitar resaltado', click: () => send(null) });
  return items;
}

// ---------- IPC ----------
ipcMain.handle('settings:get', () => loadSettings());
ipcMain.handle('settings:set', (e, patch) => { const s = Object.assign(loadSettings(), patch); saveSettings(s); return s; });
ipcMain.handle('theme:set', (e, t) => { nativeTheme.themeSource = t === 'light' || t === 'dark' ? t : 'system'; return nativeTheme.shouldUseDarkColors; });
ipcMain.handle('theme:isDark', () => nativeTheme.shouldUseDarkColors);

ipcMain.handle('dialog:openFolder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Abrir carpeta', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:openFile', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Abrir documento', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Documentos de texto', extensions: ['md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'csv', 'html', 'xml', 'log'] }, { name: 'Todos los archivos', extensions: ['*'] }]
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('dialog:confirm', async (e, opts) => {
  const r = await dialog.showMessageBox(win, { type: opts.type || 'question', buttons: opts.buttons, defaultId: opts.defaultId || 0, cancelId: opts.cancelId, title: 'ValleRead', message: opts.message, detail: opts.detail, noLink: true });
  return r.response;
});

ipcMain.handle('fs:tree', (e, root) => listTree(root));
ipcMain.handle('fs:stat', async (e, p) => { try { const st = await fsp.stat(p); return { isDir: st.isDirectory(), mtime: st.mtimeMs, size: st.size }; } catch (er) { return null; } });
ipcMain.handle('fs:read', async (e, p) => { const buf = await fsp.readFile(p); const st = await fsp.stat(p); return { text: decode(buf), mtime: st.mtimeMs }; });
ipcMain.handle('fs:write', (e, p, text) => writeText(p, text));
ipcMain.handle('fs:create', async (e, dir, name, content) => {
  let target = path.join(dir, name);
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, base + ' ' + i + ext);
  await fsp.writeFile(target, content || '', 'utf8');
  return target;
});
ipcMain.handle('fs:mkdir', async (e, dir, name) => {
  let target = path.join(dir, name);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, name + ' ' + i);
  await fsp.mkdir(target, { recursive: true });
  return target;
});
ipcMain.handle('fs:rename', async (e, from, toName) => {
  const to = path.join(path.dirname(from), toName);
  if (fs.existsSync(to) && to.toLowerCase() !== from.toLowerCase()) throw new Error('Ya existe un elemento con ese nombre.');
  await fsp.rename(from, to);
  return to;
});
ipcMain.handle('fs:trash', (e, p) => shell.trashItem(p));
ipcMain.handle('fs:countWords', async (e, files) => {
  const out = {};
  for (const f of files) {
    try { out[f] = countWords(decode(await fsp.readFile(f))); } catch (er) { out[f] = 0; }
  }
  return out;
});
ipcMain.handle('fs:readMany', async (e, files) => {
  const out = [];
  for (const f of files) { try { out.push({ path: f, text: decode(await fsp.readFile(f)) }); } catch (er) { /* omitido */ } }
  return out;
});
ipcMain.handle('search:run', (e, roots, query, opts) => searchFiles(roots, query, opts));
ipcMain.handle('search:replace', (e, files, query, replacement, opts) => replaceInFiles(files, query, replacement, opts));
ipcMain.handle('watch:set', (e, roots) => { watchRoots(roots); return true; });
ipcMain.handle('versions:list', async (e, file) => {
  const vdir = versionDirFor(file);
  try { return (await fsp.readdir(vdir)).sort().reverse().map(n => ({ name: n, path: path.join(vdir, n) })); } catch (er) { return []; }
});
ipcMain.handle('versions:read', async (e, p) => decode(await fsp.readFile(p)));
ipcMain.handle('shell:showItem', (e, p) => shell.showItemInFolder(p));
ipcMain.handle('shell:openVersions', () => { fs.mkdirSync(versionsRoot(), { recursive: true }); return shell.openPath(versionsRoot()); });
ipcMain.handle('app:initialFile', () => fileFromArgs(process.argv));
ipcMain.handle('app:version', () => app.getVersion());

// ---------- versiones nuevas ----------
let updateInfo = null;      // la última versión más nueva encontrada
let pendingInstaller = null; // instalador descargado: se lanza al cerrar la app

function noteChecked() { const st = loadSettings(); st.updateLastCheck = Date.now(); saveSettings(st); }

ipcMain.handle('update:check', async () => {
  const info = await updater.latest();
  noteChecked();
  const newer = updater.isNewer(info.version, app.getVersion());
  if (newer) updateInfo = info;
  return { newer, info };
});

ipcMain.handle('update:install', async () => {
  if (!updateInfo) throw new Error('No hay ninguna versión nueva preparada.');
  const file = await updater.download(updateInfo, p => { if (win && !win.isDestroyed()) win.webContents.send('update:progress', p); });
  pendingInstaller = file;
  const st = loadSettings(); st.updateFrom = app.getVersion(); saveSettings(st);
  // se cierra como siempre (guardando lo pendiente) y el instalador se lanza al salir
  setTimeout(() => { if (win && !win.isDestroyed()) win.close(); }, 400);
  return true;
});

app.on('quit', () => {
  if (!pendingInstaller) return;
  // --updated /S: instala sin preguntar; --force-run: vuelve a abrir ValleRead al terminar
  try { spawn(pendingInstaller, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref(); } catch (e) { /* se queda la versión actual */ }
});

// una vez al día (si está activado en Ajustes), un minuto después de abrir y luego cada hora
function autoUpdates() {
  updater.cleanOld();
  const tick = async () => {
    const s = loadSettings();
    if (s.updateAuto === false || updateInfo) return;
    if (s.updateLastCheck && Date.now() - s.updateLastCheck < updater.DAY) return;
    try {
      const info = await updater.check();
      noteChecked();
      if (info) { updateInfo = info; if (win && !win.isDestroyed()) win.webContents.send('update:available', info); }
    } catch (e) { /* sin conexión: se vuelve a intentar dentro de una hora */ }
  };
  setTimeout(tick, 60 * 1000);
  setInterval(tick, 60 * 60 * 1000);
}

function countWords(text) {
  const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/<\/?mark[^>]*>/g, '').replace(/[#>*_`~\[\]()!|-]+/g, ' ');
  const m = clean.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu);
  return m ? m.length : 0;
}

// ---------- prueba automática ----------
// VALLEREAD_TEST=<carpeta de salida> VALLEREAD_TEST_OPEN=<carpeta de documentos>
const TEST = process.env.VALLEREAD_TEST;
if (TEST) app.setPath('userData', path.join(TEST, 'datos'));

// VALLEREAD_TEST_UPDATE=<carpeta>: consulta GitHub, descarga el instalador (sin instalarlo),
// captura la ventana «Acerca de» con una versión disponible y escribe actualizacion.json
const TEST_UPDATE = process.env.VALLEREAD_TEST_UPDATE;
if (TEST_UPDATE) app.setPath('userData', path.join(TEST_UPDATE, 'datos'));

async function runUpdateTest() {
  const out = TEST_UPDATE, log = { version: app.getVersion() };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    fs.mkdirSync(out, { recursive: true });
    win.setSize(1200, 800);
    await wait(1500);
    const info = await updater.latest();
    log.latest = info.version; log.title = info.title; log.items = info.items; log.url = info.url; log.size = info.size;
    log.newer = updater.isNewer(info.version, app.getVersion());
    const file = await updater.download(info, null);
    log.downloaded = fs.statSync(file).size;
    fs.unlinkSync(file);
    // la ventana como si la publicada fuera más nueva
    const fake = Object.assign({}, info, { version: '9.9.0' });
    await win.webContents.executeJavaScript('__vr.showAbout(' + JSON.stringify(fake) + '); null', true);
    await wait(800);
    fs.writeFileSync(path.join(out, 'acerca-disponible.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript('document.querySelector(".modal-back") && document.querySelector(".modal-back").remove(); __vr.showUpdateBar(' + JSON.stringify(fake) + '); null', true);
    await wait(500);
    fs.writeFileSync(path.join(out, 'aviso.png'), (await win.webContents.capturePage()).toPNG());
  } catch (e) { log.error = String(e && e.stack || e); }
  fs.writeFileSync(path.join(out, 'actualizacion.json'), JSON.stringify(log, null, 2));
  app.exit(0);
}

async function runTest() {
  const out = TEST, folder = process.env.VALLEREAD_TEST_OPEN;
  const log = {};
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // js(): ejecuta instrucciones (sin devolver objetos); ask(): devuelve el valor de una expresión simple
  const js = code => win.webContents.executeJavaScript('(async () => { ' + code + ' ; return null; })()', true);
  const ask = expr => win.webContents.executeJavaScript('(async () => { const r = await (' + expr + '); return ["boolean", "number", "string"].includes(typeof r) ? r : null; })()', true);
  const shot = async name => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, name), img.toPNG()); };
  try {
    fs.mkdirSync(out, { recursive: true });
    win.setSize(1360, 860);
    await wait(1500);
    const files = fs.readdirSync(folder).filter(f => f.endsWith('.md')).sort();
    const ch1 = path.join(folder, files[0]);
    await js(`await __vr.openPath(${JSON.stringify(folder)}); await __vr.openDoc(${JSON.stringify(ch1)})`);
    await wait(1200); await shot('1-editar.png');
    await js(`document.activeElement.blur(); document.getElementById('btn-mode').focus();`);
    await wait(500); await shot('2-vista-hibrida.png');
    await js(`__vr.setMode('read')`); await wait(700); await shot('3-leer.png');
    await js(`__vr.setMode('edit'); __vr.openBook(${JSON.stringify(folder)})`); await wait(1500); await shot('4-lectura-seguida.png');
    const notes = path.join(folder, 'Notas', 'Personajes.md');
    await js(`await __vr.saveSettings({ theme: 'dark' }); await __vr.applyTheme(); await __vr.openDoc(${JSON.stringify(notes)})`);
    await wait(1000); await js(`document.activeElement.blur()`); await wait(400); await shot('5-oscuro-notas.png');
    await js(`__vr.search('Marta')`); await wait(1200); await shot('6-buscar.png');
    await js(`__vr.toggleSearch(false); await __vr.openDoc(${JSON.stringify(ch1)})`); await wait(800);
    log.activeIsCh1 = await ask(`__vr.S.active.path`);
    fs.appendFileSync(ch1, '\nLínea añadida desde fuera por la IA.\n', 'utf8');
    await wait(2500);
    log.externalReload = await ask(`__vr.ed.view.state.doc.toString().includes('añadida desde fuera')`);
    await shot('7-cambio-externo.png');
    await js(`(() => { const v = __vr.ed.view; v.focus(); v.dispatch({ changes: { from: v.state.doc.length, insert: '\\nTexto escrito en ValleRead.' } }); })()`);
    await wait(2200);
    log.autosave = fs.readFileSync(ch1, 'utf8').includes('Texto escrito en ValleRead.');
    await js(`__vr.saveSettings({ theme: 'light' }).then(() => __vr.applyTheme())`);
    await js(`__vr.quickOpen()`); await wait(500); await shot('8-abrir-rapido.png');
    log.versions = fs.existsSync(path.join(TEST, 'datos', 'versiones'));

    // resaltado: documento con los cinco colores, Ctrl+Mayús+H y el menú del clic derecho
    await js(`document.querySelector('.modal-back') && document.querySelector('.modal-back').remove()`);
    const rev = path.join(folder, 'Revisión.md');
    fs.writeFileSync(rev, '# Revisión\n\nEsta frase está ==pendiente de revisar== y esta otra <mark class="verde">ya está bien</mark>.\n\n' +
      '<mark class="azul">Una nota para el autor.</mark> Hay que <mark class="rojo">corregir esta parte</mark> y <mark class="morado">pensar esta</mark>.\n\n' +
      'Línea para resaltar con el atajo.\n\nLínea para resaltar con el menú.\n\n`==esto es código==` y a == b sin resaltar.\n', 'utf8');
    await js(`await __vr.openDoc(${JSON.stringify(rev)})`); await wait(800);
    await js(`document.activeElement.blur()`); await wait(300); await shot('9-resaltado-editar.png');
    const lineStart = t => `(() => { const v = __vr.ed.view; const i = v.state.doc.toString().indexOf(${JSON.stringify(t)}); v.focus(); v.dispatch({ selection: { anchor: i + 3 } }); })()`;
    await js(lineStart('Línea para resaltar con el atajo'));
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'H', modifiers: ['control', 'shift'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'H', modifiers: ['control', 'shift'] });
    await wait(300);
    await js(lineStart('Línea para resaltar con el menú'));
    win.webContents.send('edit:highlight', 'verde'); await wait(300);
    log.highlightShortcut = await ask(`__vr.ed.view.state.doc.toString().includes('==Línea para resaltar con el atajo.==')`);
    log.highlightMenu = await ask(`__vr.ed.view.state.doc.toString().includes('<mark class="verde">Línea para resaltar con el menú.</mark>')`);
    log.highlightColorSaved = await ask(`__vr.S.settings.highlightColor`);
    await shot('10-resaltado-cursor.png');
    await js(`__vr.setMode('read')`); await wait(700); await shot('11-resaltado-leer.png');
    log.readerMarks = await ask(`document.querySelectorAll('#reader mark.hl').length`);
    await js(`await __vr.saveSettings({ theme: 'dark' }); await __vr.applyTheme()`); await wait(500); await shot('12-resaltado-leer-oscuro.png');
    await js(`__vr.setMode('edit'); document.activeElement.blur()`); await wait(500); await shot('13-resaltado-editar-oscuro.png');
    await js(`await __vr.saveSettings({ theme: 'light' }); await __vr.applyTheme()`);
    await wait(1500);
    try { const m = Menu.buildFromTemplate(highlightMenu()); log.highlightMenuItems = m.items.map(i => i.label).join(', ') + ' / iconos: ' + m.items.filter(i => i.icon && !i.icon.isEmpty()).length; } catch (er) { log.highlightMenuItems = String(er); }
    log.highlightSavedToFile = fs.readFileSync(rev, 'utf8').includes('<mark class="verde">Línea para resaltar con el menú.</mark>');

    // barra de formato y modo sencillo (las marcas no se ven ni en la línea del cursor)
    const fmtDoc = path.join(folder, 'Formato.md');
    fs.writeFileSync(fmtDoc, '# Formato\n\nUna frase para poner en negrita y otra con <mark class="rojo">resaltado rojo</mark> y ==amarillo==.\n\n' +
      'Línea para título.\n\nPrimera de lista\nSegunda de lista\n\nTexto con **negrita** al final\n', 'utf8');
    await js(`await __vr.saveSettings({ showMarks: false }); await __vr.openDoc(${JSON.stringify(fmtDoc)})`); await wait(800);
    await js(`window.__fb = act => { const b = document.querySelector('#format-bar [data-act="' + act + '"]'); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); b.click(); }`);
    const doc = () => `__vr.ed.view.state.doc.toString()`;
    const put = (t, off, len) => `(() => { const v = __vr.ed.view; const i = v.state.doc.toString().indexOf(${JSON.stringify(t)}); v.focus(); v.dispatch({ selection: { anchor: i + ${off || 0}, head: i + ${(off || 0) + (len || 0)} } }); })()`;
    const key = async k => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); await wait(250); };
    await js(put('resaltado rojo', 4)); await wait(400);
    log.marksHiddenOnActiveLine = await ask(`!__vr.ed.view.contentDOM.innerText.includes('<mark') && !__vr.ed.view.contentDOM.innerText.includes('==')`);
    log.barShowsHighlight = await ask(`document.querySelector('#format-bar [data-act="hl"]').classList.contains('on')`);
    await shot('14-barra-cursor.png');
    await js(put('negrita y', 0, 7)); await js(`__fb('strong')`); await wait(200);
    log.barBold = await ask(`${doc()}.includes('poner en **negrita** y')`);
    log.barBoldActive = await ask(`document.querySelector('#format-bar [data-act="strong"]').classList.contains('on')`);
    await js(put('Línea para título', 3)); await js(`__fb('block')`); await wait(300); await shot('15-menu-titulos.png');
    await js(`document.querySelectorAll('.fb-menu .ctx-item')[2].click()`); await wait(200);
    log.barHeading = await ask(`${doc()}.includes('## Línea para título.')`);
    log.barBlockLabel = await ask(`document.querySelector('.fb-block-label').textContent`);
    await js(put('Primera de lista', 0, 33)); await js(`__fb('ul')`); await wait(200);
    log.barList = await ask(`${doc()}.includes('- Primera de lista\\n- Segunda de lista')`);
    await js(put('Formato', 0)); await js(`(() => { const v = __vr.ed.view; v.dispatch({ selection: { anchor: 0 } }); })()`);
    log.snapPrefix = await ask(`__vr.ed.view.state.selection.main.head === 2`);
    await js(put('Línea para título', 0)); await key('Backspace');
    log.backspaceHeading = await ask(`${doc()}.includes('\\nLínea para título.') && !${doc()}.includes('## Línea')`);
    await js(put('** al final', 2)); await key('Backspace');
    log.backspaceBold = await ask(`${doc()}.includes('Texto con **negrit** al final')`);
    await js(put('frase para', 0, 5)); await js(`__fb('hlMenu')`); await wait(300); await shot('16-colores.png');
    await js(`document.querySelectorAll('.fb-menu .ctx-item')[2].click()`); await wait(200);
    log.barHighlight = await ask(`${doc()}.includes('<mark class="azul">frase</mark>')`);
    await js(put('otra con', 0, 4)); await js(`__fb('link')`); await wait(300);
    await js(`document.getElementById('lk-url').value = 'https://ejemplo.es'`); await shot('17-enlace.png');
    await js(`document.querySelector('.modal .primary-btn').click()`); await wait(300);
    log.barLink = await ask(`${doc()}.includes('[otra](https://ejemplo.es)')`);
    await js(put('resaltado rojo', 4)); await js(`__fb('marks')`); await wait(400);
    log.marksShownWithToggle = await ask(`__vr.ed.view.contentDOM.innerText.includes('<mark class="rojo">')`);
    await shot('18-ver-marcas.png');
    await js(`__fb('marks')`); await wait(300);
    await js(put('otra](', -14, 75)); await wait(300); await shot('21-seleccion-resaltado.png');
    await js(`await __vr.saveSettings({ theme: 'dark' }); await __vr.applyTheme()`); await wait(500); await shot('22-seleccion-resaltado-oscuro.png');
    await js(put('negrita', 3)); await wait(500); await shot('19-barra-oscuro.png');
    await js(`await __vr.saveSettings({ theme: 'light' }); await __vr.applyTheme()`);
    await js(`__vr.setMode('read')`); await wait(600); await shot('20-formato-leer.png');
    log.barHiddenInRead = await ask(`document.getElementById('format-bar').hidden`);
    await js(`__vr.setMode('edit')`); await wait(300);
    // borrar un trozo que sale de un resaltado (o entra en él) no deja marcas a la vista
    await js(put('rojo</mark>', -1, 14)); await key('Backspace');
    log.deleteOutOfHighlight = await ask(`${doc()}.includes('<mark class="rojo">resaltado</mark> ==amarillo==')`);
    await js(put('</mark> ==amarillo', 7, 6)); await key('Backspace');
    log.deleteIntoHighlight = await ask(`${doc()}.includes('</mark>==rillo==.')`);
    await js(put('rillo==', 0, 5)); await key('Backspace');
    log.deleteWholeHighlight = await ask(`!${doc()}.includes('==')`);
    log.noMarksVisible = await ask(`!__vr.ed.view.contentDOM.innerText.includes('<mark') && !__vr.ed.view.contentDOM.innerText.includes('==') && !__vr.ed.view.contentDOM.innerText.includes('</')`);
    await shot('23-borrar-resaltado.png');
    // escribir un espacio y seguir al final de un resaltado amarillo, e Intro en medio de otro
    await js(`(() => { const v = __vr.ed.view; v.dispatch({ changes: { from: v.state.doc.length, insert: '\\nCarla ==no tenía== fin y ==dos palabras== más.\\n' } }); })()`); await wait(300);
    await js(put('== fin', 0)); await wait(100);
    for (const ch of [' ', 'd', 'e']) { win.webContents.sendInputEvent({ type: 'char', keyCode: ch }); await wait(120); }
    log.typeSpaceAtEnd = await ask(`${doc()}.includes('==no tenía de== fin')`);
    await js(put('palabras==', -1, 0)); await key('Return'); await wait(200);
    log.enterInsideHighlight = await ask(`${doc()}.includes('==dos==\\n==palabras== más.')`);
    log.noMarksAfterTyping = await ask(`!__vr.ed.view.contentDOM.innerText.includes('==')`);
    await shot('24-escribir-al-final.png');
    await wait(1500);
    log.formatSaved = fs.readFileSync(fmtDoc, 'utf8');
  } catch (e) { log.error = String(e && e.stack || e); }
  fs.writeFileSync(path.join(out, 'resultado.json'), JSON.stringify(log, null, 2));
  app.exit(0);
}

// ---------- arranque ----------
if (!TEST && !TEST_UPDATE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const f = fileFromArgs(argv);
    if (f) win.webContents.send('app:open-path', f);
  });
  app.whenReady().then(() => { createWindow(); if (!TEST && !TEST_UPDATE && app.isPackaged) autoUpdates(); });
  app.on('window-all-closed', () => { if (watcher) watcher.close().catch(() => {}); app.quit(); });
}
