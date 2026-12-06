// Interfaz de ValleRead
import { EditorView } from '@codemirror/view';
import { createEditor, replaceKeepingCursor, headingsOf, hooks, isMarkdown, isProse, highlightSelection, refreshEditor } from './editor.js';
import { COLORS, COLOR_IDS } from './highlight.js';
import { toggleInline, setBlock, toggleQuote, clearFormat, formatAt, linkAtCursor, selectedText, setLink } from './format.js';
import { renderMarkdown, renderPlain, countWords, formatNumber } from './markdown.js';
import { icon } from './icons.js';
import { CHANGELOG } from './changelog.js';

const api = window.api;
const P = api.path;
const $ = id => document.getElementById(id);
const norm = p => (p || '').toLowerCase();
const samePath = (a, b) => norm(a) === norm(b);
const baseNoExt = p => P.basename(p, P.extname(p));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const S = {
  settings: {},
  roots: [],
  trees: {},
  tabs: [],          // { kind: 'doc'|'book', path, state, dirty, savedText, mtime, scroll, timer, missing }
  active: null,
  mode: 'edit',
  expanded: new Set(),
  words: {},
  saving: 0,
  lastError: null
};

let ed = null;

// ---------- utilidades de interfaz ----------
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

function closeMenus() { document.querySelectorAll('.ctx-menu').forEach(m => m.remove()); }

function showMenu(x, y, items) {
  closeMenus();
  const m = document.createElement('div');
  m.className = 'ctx-menu';
  for (const it of items) {
    if (it.sep) { const s = document.createElement('div'); s.className = 'ctx-sep'; m.appendChild(s); continue; }
    const b = document.createElement('button');
    b.className = 'ctx-item' + (it.danger ? ' danger' : '') + (it.on ? ' on' : '') + (it.cls ? ' ' + it.cls : '');
    if (it.html) b.innerHTML = it.html; else b.textContent = it.label;
    if (it.title) b.title = it.title;
    b.addEventListener('mousedown', e => e.preventDefault());
    if (it.disabled) b.disabled = true;
    b.addEventListener('click', () => { closeMenus(); it.action(); });
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
  return m;
}

function openModal({ title, body, buttons, wide, onClose }) {
  const root = $('modal-root');
  const back = document.createElement('div');
  back.className = 'modal-back';
  const box = document.createElement('div');
  box.className = 'modal' + (wide ? ' wide' : '');
  box.innerHTML = '<div class="modal-title"></div><div class="modal-body"></div><div class="modal-buttons"></div>';
  box.querySelector('.modal-title').textContent = title;
  const b = box.querySelector('.modal-body');
  if (typeof body === 'string') b.innerHTML = body; else if (body) b.appendChild(body);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); if (onClose) onClose(); };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { const p = (buttons || []).find(x => x.primary); if (p) { e.preventDefault(); p.action(close); } }
  };
  for (const bt of buttons || []) {
    const btn = document.createElement('button');
    btn.className = bt.primary ? 'primary-btn' : 'text-btn';
    btn.textContent = bt.label;
    btn.addEventListener('click', () => bt.action(close));
    box.querySelector('.modal-buttons').appendChild(btn);
  }
  back.appendChild(box);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  root.appendChild(back);
  document.addEventListener('keydown', onKey, true);
  const first = box.querySelector('input, select, button.primary-btn');
  if (first) setTimeout(() => { first.focus(); if (first.select) first.select(); }, 0);
  return close;
}

function promptText(title, label, value) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<label class="field"><span></span><input type="text" spellcheck="false"></label>';
    wrap.querySelector('span').textContent = label;
    const input = wrap.querySelector('input');
    input.value = value || '';
    let done = false;
    openModal({
      title, body: wrap,
      onClose: () => { if (!done) resolve(null); },
      buttons: [
        { label: 'Cancelar', action: close => close() },
        { label: 'Aceptar', primary: true, action: close => { done = true; const v = input.value.trim(); close(); resolve(v || null); } }
      ]
    });
  });
}

// ---------- ajustes y tema ----------
async function saveSettings(patch) {
  Object.assign(S.settings, patch);
  await api.settings.set(patch);
}

async function applyTheme() {
  const t = S.settings.theme || 'system';
  const dark = await api.theme.set(t);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('btn-theme').innerHTML = icon(dark ? 'sun' : 'moon', 16);
}

function applyTypography() {
  const st = S.settings;
  const fonts = {
    serif: '"Literata", "Cambria", Georgia, serif',
    sans: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
    mono: '"Cascadia Mono", Consolas, monospace'
  };
  const widths = { narrow: '62ch', medium: '74ch', wide: '92ch', full: 'none' };
  const r = document.documentElement.style;
  r.setProperty('--doc-font', fonts[st.font || 'serif']);
  r.setProperty('--doc-size', (st.fontSize || 17) + 'px');
  r.setProperty('--doc-width', widths[st.lineWidth || 'medium']);
  r.setProperty('--side-w', (st.sideWidth || 270) + 'px');
  r.setProperty('--outline-w', (st.outlineWidth || 230) + 'px');
  document.body.classList.toggle('no-outline', st.showOutline === false);
}

// ---------- carpetas ----------
function rootOf(p) {
  let best = null;
  for (const r of S.roots) if (norm(p).startsWith(norm(r) + norm(P.sep)) || samePath(p, r)) if (!best || r.length > best.length) best = r;
  return best;
}

async function addRoot(dir, silent) {
  if (!S.roots.some(r => samePath(r, dir))) {
    S.roots.push(dir);
    S.expanded.add(norm(dir));
    await saveSettings({ roots: S.roots, expanded: [...S.expanded] });
  }
  const recent = [dir].concat((S.settings.recent || []).filter(r => !samePath(r, dir))).slice(0, 8);
  await saveSettings({ recent });
  await loadTree(dir);
  api.watch(S.roots);
  renderSidebar();
  if (!silent) toast('Carpeta abierta: ' + P.basename(dir));
}

async function removeRoot(dir) {
  S.roots = S.roots.filter(r => !samePath(r, dir));
  delete S.trees[dir];
  await saveSettings({ roots: S.roots });
  api.watch(S.roots);
  renderSidebar();
}

async function loadTree(root) {
  S.trees[root] = await api.fs.tree(root);
  const files = [];
  (function walk(n) { if (n.type === 'file') { if (isProse(n.path)) files.push(n.path); } else (n.children || []).forEach(walk); })(S.trees[root]);
  const need = files.filter(f => S.words[f] === undefined).slice(0, 2000);
  if (need.length) {
    const counts = await api.fs.countWords(need);
    Object.assign(S.words, counts);
  }
}

const reloadTrees = debounce(async () => {
  for (const r of S.roots) await loadTree(r);
  renderSidebar();
  updateStatus();
}, 350);

function debounce(fn, ms) {
  let t = null;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function allFiles(filter) {
  const out = [];
  for (const r of S.roots) (function walk(n) { if (n.type === 'file') { if (!filter || filter(n.path)) out.push(n.path); } else (n.children || []).forEach(walk); })(S.trees[r] || { children: [] });
  return out;
}

function filesUnder(dir) {
  const root = rootOf(dir);
  if (!root || !S.trees[root]) return [];
  let node = null;
  (function find(n) { if (node) return; if (samePath(n.path, dir)) { node = n; return; } (n.children || []).forEach(find); })(S.trees[root]);
  const out = [];
  if (node) (function walk(n) { if (n.type === 'file') out.push(n.path); else (n.children || []).forEach(walk); })(node);
  return out;
}

function folderWords(dir) {
  return filesUnder(dir).filter(isProse).reduce((s, f) => s + (S.words[f] || 0), 0);
}

// ---------- índice ----------
function renderSidebar() {
  const tree = $('tree');
  tree.innerHTML = '';
  $('side-empty').hidden = S.roots.length > 0;
  tree.hidden = S.roots.length === 0 || !$('search-panel').hidden;
  for (const r of S.roots) if (S.trees[r]) tree.appendChild(renderNode(S.trees[r], 0, true));
  renderRecent();
}

function renderNode(node, depth, isRoot) {
  const wrap = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'tree-row' + (node.type === 'dir' ? ' dir' : ' file') + (isRoot ? ' root' : '');
  row.style.paddingLeft = (8 + depth * 14) + 'px';
  row.dataset.path = node.path;
  const open = S.expanded.has(norm(node.path));
  if (node.type === 'dir') {
    row.innerHTML = '<span class="chev' + (open ? ' open' : '') + '">' + icon('chevron', 14) + '</span>' + icon('folder', 16) + '<span class="name"></span>';
    if (isRoot) row.innerHTML += '<span class="count" title="Palabras en la carpeta">' + formatNumber(folderWords(node.path)) + '</span>';
  } else {
    const isAct = S.active && S.active.kind === 'doc' && samePath(S.active.path, node.path);
    if (isAct) row.classList.add('active');
    row.innerHTML = icon('file', 16) + '<span class="name"></span>' + (S.settings.showCounts !== false && S.words[node.path] !== undefined && isProse(node.path) ? '<span class="count">' + formatNumber(S.words[node.path]) + '</span>' : '');
  }
  row.querySelector('.name').textContent = node.type === 'file' && isMarkdown(node.path) ? baseNoExt(node.path) : node.name;
  row.title = node.path;
  row.addEventListener('click', () => {
    if (node.type === 'dir') { toggleDir(node.path); return; }
    openDoc(node.path);
  });
  row.addEventListener('contextmenu', e => { e.preventDefault(); nodeMenu(e.clientX, e.clientY, node, isRoot); });
  wrap.appendChild(row);
  if (node.type === 'dir' && open) {
    const kids = document.createElement('div');
    for (const c of node.children || []) kids.appendChild(renderNode(c, depth + 1, false));
    if (!node.children || node.children.length === 0) {
      const e = document.createElement('div'); e.className = 'tree-empty'; e.style.paddingLeft = (30 + depth * 14) + 'px'; e.textContent = 'Carpeta vacía'; kids.appendChild(e);
    }
    wrap.appendChild(kids);
  }
  return wrap;
}

function toggleDir(p) {
  if (S.expanded.has(norm(p))) S.expanded.delete(norm(p)); else S.expanded.add(norm(p));
  saveSettings({ expanded: [...S.expanded] });
  renderSidebar();
}

function nodeMenu(x, y, node, isRoot) {
  const dir = node.type === 'dir' ? node.path : P.dirname(node.path);
  const items = [];
  if (node.type === 'dir') {
    items.push({ label: 'Leer seguido', action: () => openBook(node.path) });
    items.push({ label: 'Nuevo documento', action: () => newDoc(node.path) });
    items.push({ label: 'Nueva carpeta', action: () => newFolder(node.path) });
    items.push({ sep: true });
    items.push({ label: 'Palabras: ' + formatNumber(folderWords(node.path)), disabled: true, action: () => {} });
  } else {
    items.push({ label: 'Abrir', action: () => openDoc(node.path) });
    items.push({ label: 'Nuevo documento aquí', action: () => newDoc(dir) });
    items.push({ label: 'Versiones anteriores…', action: () => showVersions(node.path) });
  }
  items.push({ sep: true });
  items.push({ label: 'Mostrar en el Explorador', action: () => api.showItem(node.path) });
  if (!isRoot) {
    items.push({ label: 'Cambiar nombre…', action: () => renamePath(node.path) });
    items.push({ label: 'Mover a la papelera', danger: true, action: () => trashPath(node.path) });
  } else {
    items.push({ label: 'Actualizar', action: () => reloadTrees() });
    items.push({ label: 'Quitar del índice', action: () => removeRoot(node.path) });
  }
  showMenu(x, y, items);
}

function renderRecent() {
  const rec = (S.settings.recent || []).filter(r => !S.roots.some(x => samePath(x, r)));
  for (const id of ['recent', 'welcome-recent']) {
    const el = $(id);
    el.innerHTML = rec.length ? '<div class="recent-title">Recientes</div>' : '';
    for (const r of rec) {
      const b = document.createElement('button');
      b.className = 'recent-item';
      b.innerHTML = icon('folder', 15) + '<span></span>';
      b.querySelector('span').textContent = r;
      b.addEventListener('click', async () => {
        const st = await api.fs.stat(r);
        if (!st) { toast('Esa carpeta ya no existe'); saveSettings({ recent: (S.settings.recent || []).filter(x => !samePath(x, r)) }); renderRecent(); return; }
        addRoot(r);
      });
      el.appendChild(b);
    }
  }
}

// ---------- abrir ----------
async function openPath(p) {
  const st = await api.fs.stat(p);
  if (!st) { toast('No se encuentra: ' + p); return; }
  if (st.isDir) { await addRoot(p); return; }
  if (!rootOf(p)) await addRoot(P.dirname(p), true);
  await openDoc(p);
}

async function openFolderDialog() { const d = await api.dialog.openFolder(); if (d) addRoot(d); }
async function openFileDialog() { const fs = await api.dialog.openFile(); for (const f of fs) await openPath(f); }

function findTab(p, kind) { return S.tabs.find(t => t.kind === (kind || 'doc') && samePath(t.path, p)); }

async function openDoc(p, opts) {
  let tab = findTab(p);
  if (!tab) {
    let r;
    try { r = await api.fs.read(p); } catch (e) { toast('No se puede abrir ' + P.basename(p)); return null; }
    tab = { kind: 'doc', path: p, state: null, dirty: false, savedText: r.text, mtime: r.mtime, scroll: 0 };
    tab.state = ed.makeState(p, r.text);
    S.words[p] = countWords(r.text);
    markBaseline(p, S.words[p]);
    const idx = S.active ? S.tabs.indexOf(S.active) + 1 : S.tabs.length;
    S.tabs.splice(idx, 0, tab);
  }
  activate(tab);
  if (opts && opts.line) selectAt(opts.line, opts.col || 0, opts.len || 0);
  persistTabs();
  return tab;
}

function activate(tab) {
  if (S.active && S.active.kind === 'doc' && S.active !== tab) {
    S.active.state = ed.view.state;
    S.active.scroll = ed.view.scrollDOM.scrollTop;
  }
  S.active = tab;
  hideBanner();
  if (tab && tab.kind === 'doc') {
    ed.view.setState(tab.state);
    requestAnimationFrame(() => { ed.view.scrollDOM.scrollTop = tab.scroll || 0; });
    if (tab.conflict) showConflict(tab);
  }
  render();
  sendEditorInfo();
  if (tab && tab.kind === 'doc' && S.mode === 'edit') setTimeout(() => ed.view.focus(), 0);
}

function selectAt(line, col, len) {
  const doc = ed.view.state.doc;
  if (line > doc.lines) return;
  const l = doc.line(line);
  const from = Math.min(l.to, l.from + col);
  const to = Math.min(l.to, from + len);
  if (S.mode !== 'edit') setMode('edit');
  ed.view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
  ed.view.focus();
}

async function closeTab(tab) {
  if (tab.kind === 'doc') {
    if (tab === S.active) tab.state = ed.view.state;
    if (tab.dirty) await saveTab(tab);
  }
  const i = S.tabs.indexOf(tab);
  S.tabs.splice(i, 1);
  if (S.active === tab) activate(S.tabs[Math.min(i, S.tabs.length - 1)] || null);
  else render();
  persistTabs();
}

function persistTabs() {
  saveSettings({
    openTabs: S.tabs.map(t => ({ kind: t.kind, path: t.path })),
    activeTab: S.active ? { kind: S.active.kind, path: S.active.path } : null
  });
}

// ---------- guardar ----------
function currentText(tab) { return (tab === S.active ? ed.view.state : tab.state).doc.toString(); }

async function saveTab(tab) {
  if (tab.kind !== 'doc') return;
  clearTimeout(tab.timer);
  if (tab === S.active) tab.state = ed.view.state;
  const text = currentText(tab);
  if (text === tab.savedText && !tab.missing) { tab.dirty = false; renderTabs(); return; }
  S.saving++;
  updateSaved();
  try {
    const r = await api.fs.write(tab.path, text);
    tab.savedText = text; tab.mtime = r.mtime; tab.missing = false;
    if (currentText(tab) === text) tab.dirty = false;
    S.lastError = null;
    S.words[tab.path] = countWords(text);
  } catch (e) {
    S.lastError = 'No se pudo guardar ' + P.basename(tab.path) + ': ' + e.message;
    toast(S.lastError);
  } finally {
    S.saving--;
    renderTabs(); updateSaved(); updateStatus(); refreshCounts();
  }
}

async function saveAll() { for (const t of S.tabs.slice()) if (t.dirty) await saveTab(t); }

const refreshCounts = debounce(() => {
  document.querySelectorAll('.tree-row.file').forEach(row => {
    const c = row.querySelector('.count');
    const w = S.words[row.dataset.path];
    if (c && w !== undefined) c.textContent = formatNumber(w);
  });
  document.querySelectorAll('.tree-row.root').forEach(row => {
    const c = row.querySelector('.count');
    if (c) c.textContent = formatNumber(folderWords(row.dataset.path));
  });
}, 400);

function onEditorChange(u) {
  const tab = S.active;
  if (!tab || tab.kind !== 'doc') return;
  tab.state = u.state;
  const external = u.transactions.every(tr => tr.isUserEvent('external'));
  if (external) { tab.savedText = u.state.doc.toString(); return; }
  tab.dirty = true;
  renderTabs();
  updateSaved();
  clearTimeout(tab.timer);
  tab.timer = setTimeout(() => saveTab(tab), 800);
  S.words[tab.path] = countWords(u.state.doc.toString());
  updateStatusSoon();
  updateOutlineSoon();
}

function onEditorCursor(u) {
  if (S.active && S.active.kind === 'doc') S.active.state = u.state;
  updateFormatBarSoon();
  updateStatusSoon();
  highlightOutlineSoon();
}

// ---------- cambios desde fuera ----------
async function onFsChanged(ev) {
  if (ev.kind !== 'change') reloadTrees();
  const tab = findTab(ev.path);
  if (ev.kind === 'unlink' && tab) { tab.missing = true; renderTabs(); toast('«' + P.basename(ev.path) + '» se ha borrado o movido fuera de ValleRead'); return; }
  if (ev.kind === 'add' && tab && tab.missing) tab.missing = false;
  if (ev.kind !== 'change' && ev.kind !== 'add') return;
  let r;
  try { r = await api.fs.read(ev.path); } catch (e) { return; }
  S.words[ev.path] = countWords(r.text);
  refreshCounts();
  if (!tab) { if (S.active && S.active.kind === 'book') refreshBookSoon(); return; }
  if (r.text === tab.savedText) return;
  if (tab === S.active) tab.state = ed.view.state;
  if (!tab.dirty) {
    applyExternal(tab, r.text);
    toast('Actualizado desde fuera: ' + P.basename(tab.path));
  } else {
    tab.conflict = r.text;
    if (tab === S.active) showConflict(tab);
  }
}

function applyExternal(tab, text) {
  tab.savedText = text; tab.conflict = null; tab.dirty = false;
  if (tab === S.active) {
    replaceKeepingCursor(ed.view, text);
    tab.state = ed.view.state;
    if (S.mode === 'read') renderReader();
  } else {
    const old = tab.state.doc.toString();
    let a = 0; const max = Math.min(old.length, text.length);
    while (a < max && old.charCodeAt(a) === text.charCodeAt(a)) a++;
    let b = 0;
    while (b < max - a && old.charCodeAt(old.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
    tab.state = tab.state.update({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) } }).state;
  }
  renderTabs();
  updateStatus();
  updateOutline();
}

function showConflict(tab) {
  const b = $('banner');
  b.hidden = false;
  b.innerHTML = '<span>«' + esc(P.basename(tab.path)) + '» ha cambiado fuera de ValleRead y tú también tienes cambios.</span>' +
    '<button class="text-btn" id="cf-disk">Cargar la versión del disco</button><button class="primary-btn" id="cf-mine">Mantener la mía</button>';
  $('cf-disk').onclick = () => { const t = tab.conflict; tab.conflict = null; hideBanner(); applyExternal(tab, t); };
  $('cf-mine').onclick = () => { tab.conflict = null; hideBanner(); tab.savedText = null; saveTab(tab); };
}
function hideBanner() { $('banner').hidden = true; $('banner').innerHTML = ''; }

// ---------- pestañas ----------
function renderTabs() {
  const el = $('tabs');
  el.innerHTML = '';
  for (const t of S.tabs) {
    const d = document.createElement('div');
    d.className = 'tab' + (t === S.active ? ' active' : '') + (t.dirty ? ' dirty' : '') + (t.missing ? ' missing' : '');
    const name = t.kind === 'book' ? 'Leer: ' + P.basename(t.path) : (isMarkdown(t.path) ? baseNoExt(t.path) : P.basename(t.path));
    d.innerHTML = (t.kind === 'book' ? icon('book', 14) : '') + '<span class="tab-name"></span><button class="tab-close" title="Cerrar (Ctrl+W)">' + icon('close', 14) + '</button>';
    d.querySelector('.tab-name').textContent = name;
    d.title = t.path;
    d.addEventListener('mousedown', e => {
      if (e.button === 1) { e.preventDefault(); closeTab(t); return; }
      if (e.button === 0 && !e.target.closest('.tab-close')) activate(t);
    });
    d.querySelector('.tab-close').addEventListener('click', e => { e.stopPropagation(); closeTab(t); });
    d.addEventListener('contextmenu', e => {
      e.preventDefault();
      const items = [
        { label: 'Cerrar', action: () => closeTab(t) },
        { label: 'Cerrar las demás', action: async () => { for (const o of S.tabs.slice()) if (o !== t) await closeTab(o); } }
      ];
      if (t.kind === 'doc') {
        items.push({ sep: true });
        items.push({ label: 'Cambiar nombre…', action: () => renamePath(t.path) });
        items.push({ label: 'Versiones anteriores…', action: () => showVersions(t.path) });
        items.push({ label: 'Mostrar en el Explorador', action: () => api.showItem(t.path) });
      }
      showMenu(e.clientX, e.clientY, items);
    });
    el.appendChild(d);
  }
  if (S.active) {
    const a = el.querySelector('.tab.active');
    if (a) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

// ---------- modos ----------
// ---------- resaltado ----------
// Ctrl+Mayús+H resalta con el último color elegido en el menú del clic derecho (al principio, amarillo)
hooks.highlightColor = () => COLOR_IDS.includes(S.settings.highlightColor) ? S.settings.highlightColor : 'amarillo';

function sendEditorInfo() {
  const t = S.active;
  api.editorInfo({ markdown: !!(t && t.kind === 'doc' && isMarkdown(t.path)), color: hooks.highlightColor() });
}

function onHighlightMenu(color) {
  const t = S.active;
  if (!t || t.kind !== 'doc' || !isMarkdown(t.path) || S.mode !== 'edit') return;
  if (color && color !== hooks.highlightColor()) { saveSettings({ highlightColor: color }); sendEditorInfo(); }
  highlightSelection(ed.view, color, false);
  ed.view.focus();
}

// ---------- barra de formato ----------
// Encima del documento Markdown en modo Editar. Las marcas no se ven (salvo con «Ver marcas»): se pone el
// formato seleccionando el texto y pulsando un botón, como en un procesador de textos.
hooks.showMarks = () => !!S.settings.showMarks;
hooks.askLink = () => askLink();

const BLOCKS = [
  { id: 'p', label: 'Texto normal', key: 'Ctrl+0' },
  { id: 'h1', label: 'Título 1', key: 'Ctrl+1' },
  { id: 'h2', label: 'Título 2', key: 'Ctrl+2' },
  { id: 'h3', label: 'Título 3', key: 'Ctrl+3' }
];

function mdEditing() {
  const t = S.active;
  return !!(t && t.kind === 'doc' && isMarkdown(t.path) && S.mode === 'edit');
}

function runFormat(fn) {
  if (!mdEditing()) return;
  fn(ed.view);
  ed.view.focus();
  updateFormatBar();
}

const FORMAT_ACTIONS = {
  strong: () => runFormat(v => toggleInline(v, 'strong')),
  em: () => runFormat(v => toggleInline(v, 'em')),
  strike: () => runFormat(v => toggleInline(v, 'strike')),
  hl: () => runFormat(v => highlightSelection(v, hooks.highlightColor(), true)),
  hlMenu: btn => {
    const cur = formatAt(ed.view.state).hl;
    const items = COLORS.map(c => ({
      html: '<span class="sw hl-' + c.id + '"></span>' + c.label, on: cur === c.id,
      action: () => { if (c.id !== hooks.highlightColor()) { saveSettings({ highlightColor: c.id }); sendEditorInfo(); } runFormat(v => highlightSelection(v, c.id, false)); }
    }));
    items.push({ sep: true }, { label: 'Quitar resaltado', disabled: !cur && ed.view.state.selection.main.empty, action: () => runFormat(v => highlightSelection(v, null, false)) });
    popupUnder(btn, 'hlMenu', items);
  },
  block: btn => {
    const cur = formatAt(ed.view.state).block;
    popupUnder(btn, 'block', BLOCKS.map(b => ({
      html: '<span class="blk blk-' + b.id + '">' + b.label + '</span><kbd>' + b.key + '</kbd>', on: cur === b.id, cls: 'blk-item',
      action: () => runFormat(v => setBlock(v, b.id))
    })));
  },
  ul: () => runFormat(v => setBlock(v, 'ul')),
  ol: () => runFormat(v => setBlock(v, 'ol')),
  task: () => runFormat(v => setBlock(v, 'task')),
  quote: () => runFormat(v => toggleQuote(v)),
  link: () => askLink(),
  clear: () => runFormat(v => clearFormat(v)),
  marks: () => {
    saveSettings({ showMarks: !S.settings.showMarks });
    refreshEditor(ed.view);
    updateFormatBar();
    if (mdEditing()) ed.view.focus();
    toast(S.settings.showMarks ? 'Se ven las marcas de Markdown en la línea que editas' : 'Las marcas de Markdown quedan ocultas');
  }
};

function popupUnder(btn, id, items) {
  const r = btn.getBoundingClientRect();
  const m = showMenu(r.left, r.bottom + 4, items);
  m.dataset.for = id;
  m.classList.add('fb-menu');
}

function buildFormatBar() {
  const bar = $('format-bar');
  const sep = '<span class="fb-sep"></span>';
  const b = (act, inner, title, cls) => '<button class="fb-btn' + (cls ? ' ' + cls : '') + '" data-act="' + act + '" title="' + esc(title) + '">' + inner + '</button>';
  bar.innerHTML =
    b('block', '<span class="fb-block-label">Texto normal</span>' + icon('chevronDown', 14), 'Estilo del párrafo: texto normal o título', 'fb-block') + sep +
    b('strong', '<b>N</b>', 'Negrita (Ctrl+B)', 'fb-txt') +
    b('em', '<i>K</i>', 'Cursiva (Ctrl+I)', 'fb-txt fb-it') +
    b('strike', '<s>abc</s>', 'Tachado (Ctrl+Mayús+X)', 'fb-txt fb-st') + sep +
    '<span class="fb-split">' + b('hl', icon('marker', 18) + '<span class="fb-hl-bar"></span>', 'Resaltar con este color (Ctrl+Mayús+H). Otra vez, lo quita', 'fb-hl') +
    b('hlMenu', icon('chevronDown', 14), 'Elegir el color del resaltado', 'fb-arrow') + '</span>' + sep +
    b('ul', icon('listUl', 18), 'Lista con viñetas') +
    b('ol', icon('listOl', 18), 'Lista numerada') +
    b('task', icon('listTask', 18), 'Lista de tareas (con casillas)') +
    b('quote', icon('quote', 18), 'Cita') + sep +
    b('link', icon('link', 18), 'Enlace (Ctrl+K)') +
    b('clear', icon('eraser', 18), 'Quitar el formato (negrita, cursiva, tachado y resaltados) de la selección o la línea') +
    '<span class="grow"></span>' +
    b('marks', icon('code', 16) + '<span>Ver marcas</span>', 'Ver las marcas de Markdown (#, **, ==…) en la línea que editas', 'fb-marks');
  let wasOpen = null;
  bar.addEventListener('mousedown', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    e.preventDefault();   // el foco se queda en el texto
    wasOpen = document.querySelector('.ctx-menu[data-for="' + btn.dataset.act + '"]') ? btn.dataset.act : null;
  });
  bar.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const act = btn.dataset.act;
    if (wasOpen === act) { wasOpen = null; return; }   // segundo clic en el desplegable: solo se cierra
    if (FORMAT_ACTIONS[act]) FORMAT_ACTIONS[act](btn);
  });
}

function updateFormatBar() {
  const bar = $('format-bar');
  const show = mdEditing();
  bar.hidden = !show;
  if (!show) return;
  const f = formatAt(ed.view.state);
  const on = (act, v) => { const el = bar.querySelector('[data-act="' + act + '"]'); if (el) el.classList.toggle('on', !!v); };
  on('strong', f.strong); on('em', f.em); on('strike', f.strike);
  on('ul', f.block === 'ul'); on('ol', f.block === 'ol'); on('task', f.block === 'task'); on('quote', f.quote);
  on('link', f.link); on('hl', f.hl); on('marks', S.settings.showMarks);
  const blk = BLOCKS.find(x => x.id === f.block);
  bar.querySelector('.fb-block-label').textContent = blk ? blk.label : /^h\d$/.test(f.block) ? 'Título ' + f.block[1] : 'Texto normal';
  const color = f.hl || hooks.highlightColor();
  bar.querySelector('.fb-hl-bar').className = 'fb-hl-bar hl-' + color;
}
let formatBarFrame = 0;
function updateFormatBarSoon() {
  if (formatBarFrame) return;
  formatBarFrame = requestAnimationFrame(() => { formatBarFrame = 0; updateFormatBar(); });
}

function askLink() {
  if (!mdEditing()) return;
  const view = ed.view;
  const cur = linkAtCursor(view.state);
  const wrap = document.createElement('div');
  wrap.innerHTML = '<label class="field"><span>Dirección: una página web o un documento de la carpeta</span><input type="text" id="lk-url" spellcheck="false" placeholder="https://…"></label>' +
    '<label class="field"><span>Texto que se ve</span><input type="text" id="lk-text"></label>';
  const url = wrap.querySelector('#lk-url'), text = wrap.querySelector('#lk-text');
  url.value = cur ? cur.url : '';
  text.value = cur ? cur.text : selectedText(view.state);
  const done = () => setTimeout(() => { view.focus(); updateFormatBar(); }, 0);
  const buttons = [];
  if (cur) buttons.push({ label: 'Quitar enlace', action: c => { c(); setLink(view, cur.text, ''); done(); } });
  buttons.push({ label: 'Cancelar', action: c => { c(); done(); } });
  buttons.push({ label: cur ? 'Cambiar' : 'Poner enlace', primary: true, action: c => {
    const u = url.value.trim();
    if (!u) { url.focus(); return; }
    c(); setLink(view, text.value, u); done();
  } });
  openModal({ title: cur ? 'Cambiar el enlace' : 'Poner un enlace', body: wrap, buttons });
}

function setMode(m) {
  S.mode = m;
  render();
  if (m === 'edit' && S.active && S.active.kind === 'doc') setTimeout(() => ed.view.focus(), 0);
}

function render() {
  const tab = S.active;
  const hasDoc = !!tab;
  $('welcome').hidden = hasDoc;
  const showEditor = hasDoc && tab.kind === 'doc' && S.mode === 'edit';
  $('editor').hidden = !showEditor;
  $('reader').hidden = !hasDoc || showEditor;
  if (hasDoc && !showEditor) {
    if (tab.kind === 'book') renderBook(tab); else renderReader();
  }
  $('btn-mode').textContent = tab && tab.kind === 'book' ? 'Lectura seguida' : (S.mode === 'edit' ? 'Editar' : 'Leer');
  $('btn-mode').disabled = !tab || tab.kind === 'book';
  document.title = tab ? (tab.kind === 'book' ? P.basename(tab.path) : P.basename(tab.path)) + ' — ValleRead' : 'ValleRead';
  renderTabs();
  renderSidebar();
  updateStatus();
  updateSaved();
  updateOutline();
  updateFormatBar();
}

function renderReader() {
  const tab = S.active;
  if (!tab || tab.kind !== 'doc') return;
  const text = currentText(tab);
  const r = $('reader');
  r.className = 'reader';
  r.innerHTML = isMarkdown(tab.path) ? renderMarkdown(text, tab.path) : renderPlain(text);
}

// ---------- lectura seguida ----------
async function openBook(dir) {
  let tab = findTab(dir, 'book');
  if (!tab) {
    tab = { kind: 'book', path: dir, scroll: 0 };
    S.tabs.push(tab);
  }
  activate(tab);
  persistTabs();
}

const refreshBookSoon = debounce(() => { if (S.active && S.active.kind === 'book') renderBook(S.active); }, 500);

async function renderBook(tab) {
  await saveAll();
  // primero los documentos de la propia carpeta; si no tiene, los de sus subcarpetas
  const all = filesUnder(tab.path).filter(isMarkdown);
  const direct = all.filter(f => samePath(P.dirname(f), tab.path));
  const files = direct.length ? direct : all;
  const docs = await api.fs.readMany(files);
  const r = $('reader');
  r.className = 'reader book';
  const total = docs.reduce((s, d) => s + countWords(d.text), 0);
  let html = '<header class="book-head"><h1 class="book-title">' + esc(P.basename(tab.path)) + '</h1><p class="book-meta">' +
    docs.length + ' documentos · ' + formatNumber(total) + ' palabras</p><ol class="book-toc">';
  docs.forEach((d, i) => { html += '<li><a href="#" data-chapter="' + i + '">' + esc(baseNoExt(d.path)) + '</a><span>' + formatNumber(countWords(d.text)) + '</span></li>'; });
  html += '</ol></header>';
  docs.forEach((d, i) => {
    html += '<section class="chapter" id="chapter-' + i + '"><div class="chapter-bar"><span>' + esc(P.relative(tab.path, d.path)) + '</span>' +
      '<button class="text-btn" data-edit="' + esc(d.path) + '">Editar</button></div>' + renderMarkdown(d.text, d.path, 'c' + i + 'h') + '</section>';
  });
  if (!docs.length) html += '<p class="book-meta">No hay documentos Markdown en esta carpeta.</p>';
  const keep = r.scrollTop;
  r.innerHTML = html;
  r.scrollTop = keep;
  updateOutline();
}

// ---------- esquema ----------
const updateOutlineSoon = debounce(() => updateOutline(), 400);
const highlightOutlineSoon = debounce(() => highlightOutline(), 120);

function updateOutline() {
  const list = $('outline-list');
  list.innerHTML = '';
  const tab = S.active;
  if (!tab) return;
  let items = [];
  if (tab.kind === 'doc' && S.mode === 'edit') {
    if (isMarkdown(tab.path)) items = headingsOf(ed.view.state).map(h => ({ level: h.level, text: h.text, go: () => { ed.view.dispatch({ selection: { anchor: h.pos }, effects: EditorView.scrollIntoView(h.pos, { y: 'start', yMargin: 40 }) }); ed.view.focus(); }, pos: h.pos }));
  } else {
    const r = $('reader');
    const sel = tab.kind === 'book' ? '.chapter > h1, .chapter > h2, .chapter > h3' : 'h1, h2, h3, h4';
    r.querySelectorAll(sel).forEach(h => items.push({ level: +h.tagName[1], text: h.textContent, go: () => h.scrollIntoView({ block: 'start', behavior: 'smooth' }) }));
  }
  if (!items.length) { list.innerHTML = '<div class="outline-empty">' + (tab.kind === 'doc' && !isMarkdown(tab.path) ? 'Sin títulos' : 'Este documento no tiene títulos') + '</div>'; return; }
  const minLevel = Math.min(...items.map(i => i.level));
  for (const it of items) {
    const b = document.createElement('button');
    b.className = 'outline-item lvl' + (it.level - minLevel + 1);
    b.textContent = it.text;
    if (it.pos !== undefined) b.dataset.pos = it.pos;
    b.addEventListener('click', it.go);
    list.appendChild(b);
  }
  highlightOutline();
}

function highlightOutline() {
  if (!S.active || S.active.kind !== 'doc' || S.mode !== 'edit') return;
  const head = ed.view.state.selection.main.head;
  let cur = null;
  document.querySelectorAll('#outline-list .outline-item').forEach(b => { b.classList.remove('current'); if (+b.dataset.pos <= head) cur = b; });
  if (cur) cur.classList.add('current');
}

// ---------- estado ----------
const updateStatusSoon = debounce(() => updateStatus(), 150);

function todayKey() { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

function markBaseline(p, words) {
  const day = S.settings.daily && S.settings.daily.date === todayKey() ? S.settings.daily : { date: todayKey(), base: {} };
  if (day.base[p] === undefined) { day.base[p] = words; saveSettings({ daily: day }); }
}

function todayProgress() {
  const day = S.settings.daily;
  if (!day || day.date !== todayKey()) return 0;
  let sum = 0;
  for (const p in day.base) if (S.words[p] !== undefined) sum += Math.max(0, S.words[p] - day.base[p]);
  return sum;
}

function updateStatus() {
  const tab = S.active;
  const w = $('st-words'), f = $('st-folder'), g = $('st-goal');
  if (!tab) { w.textContent = ''; f.textContent = ''; g.textContent = ''; return; }
  if (tab.kind === 'doc') {
    const st = ed.view.state;
    const sel = st.selection.main;
    const words = S.words[tab.path] !== undefined ? S.words[tab.path] : countWords(st.doc.toString());
    let txt = formatNumber(words) + ' palabras';
    if (!sel.empty) txt = formatNumber(countWords(st.sliceDoc(sel.from, sel.to))) + ' de ' + txt;
    w.textContent = txt;
    const dir = P.dirname(tab.path);
    f.textContent = rootOf(tab.path) ? 'Carpeta «' + P.basename(dir) + '»: ' + formatNumber(folderWords(dir)) : '';
  } else {
    w.textContent = '';
    f.textContent = 'Carpeta «' + P.basename(tab.path) + '»: ' + formatNumber(folderWords(tab.path)) + ' palabras';
  }
  const goal = +S.settings.dailyGoal || 0;
  const prog = todayProgress();
  g.textContent = goal ? 'Hoy: ' + formatNumber(prog) + ' de ' + formatNumber(goal) : (prog ? 'Hoy: +' + formatNumber(prog) : '');
  g.classList.toggle('done', goal > 0 && prog >= goal);
}

function updateSaved() {
  const el = $('st-saved');
  const tab = S.active;
  if (S.lastError) { el.textContent = 'Error al guardar'; el.className = 'err'; el.title = S.lastError; return; }
  el.title = '';
  if (S.saving > 0 || (tab && tab.dirty)) { el.textContent = 'Guardando…'; el.className = ''; return; }
  el.textContent = tab && tab.kind === 'doc' ? 'Guardado' : '';
  el.className = 'ok';
}

// ---------- crear, renombrar, borrar ----------
function suggestName(dir) {
  const names = filesUnder(dir).filter(f => samePath(P.dirname(f), dir)).map(f => P.basename(f));
  let max = 0, width = 0, sep = ' ';
  for (const n of names) {
    const m = /^(\d+)([\s._-]+)/.exec(n);
    if (m) { if (+m[1] >= max) { max = +m[1]; width = m[1].length; sep = m[2]; } }
  }
  if (max > 0) return String(max + 1).padStart(width, '0') + sep;
  return 'Nuevo documento';
}

async function newDoc(dir) {
  if (!dir) dir = S.active ? (S.active.kind === 'book' ? S.active.path : P.dirname(S.active.path)) : S.roots[0];
  if (!dir) { toast('Abre primero una carpeta'); return; }
  let name = await promptText('Nuevo documento', 'Nombre del documento en «' + P.basename(dir) + '»', suggestName(dir));
  if (!name) return;
  if (!P.extname(name) || !/^\.[a-z0-9]{1,8}$/i.test(P.extname(name))) name += '.md';
  const title = baseNoExt(name).replace(/^\d+[\s._-]+/, '');
  const p = await api.fs.create(dir, name, isMarkdown(name) ? '# ' + title + '\n\n' : '');
  S.expanded.add(norm(dir));
  if (!rootOf(p)) await addRoot(dir, true); else await reloadTreesNow();
  const tab = await openDoc(p);
  if (tab) { const end = ed.view.state.doc.length; ed.view.dispatch({ selection: { anchor: end } }); }
}

async function reloadTreesNow() { for (const r of S.roots) await loadTree(r); renderSidebar(); }

async function newFolder(dir) {
  const name = await promptText('Nueva carpeta', 'Nombre de la carpeta', 'Nueva carpeta');
  if (!name) return;
  await api.fs.mkdir(dir, name);
  S.expanded.add(norm(dir));
  await reloadTreesNow();
}

async function renamePath(p) {
  const ext = P.extname(p);
  const isFile = !!(await api.fs.stat(p)) && !(await api.fs.stat(p)).isDir;
  const current = isFile && isMarkdown(p) ? baseNoExt(p) : P.basename(p);
  let name = await promptText('Cambiar nombre', 'Nuevo nombre', current);
  if (!name || name === current) return;
  if (isFile && isMarkdown(p) && !P.extname(name)) name += ext;
  const tab = findTab(p);
  if (tab && tab.dirty) await saveTab(tab);
  try {
    const to = await api.fs.rename(p, name);
    for (const t of S.tabs) {
      if (samePath(t.path, p)) t.path = to;
      else if (norm(t.path).startsWith(norm(p) + norm(P.sep))) t.path = to + t.path.slice(p.length);
    }
    if (tab) { if (tab === S.active) tab.state = ed.view.state; const text = tab.state.doc.toString(); tab.state = ed.makeState(to, text, tab.state.selection); if (tab === S.active) ed.view.setState(tab.state); }
    S.words[to] = S.words[p];
    await reloadTreesNow();
    render();
    persistTabs();
  } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
}

async function trashPath(p) {
  const r = await api.dialog.confirm({ type: 'warning', message: '¿Mover «' + P.basename(p) + '» a la papelera?', detail: 'Podrás recuperarlo desde la papelera de Windows.', buttons: ['Mover a la papelera', 'Cancelar'], defaultId: 1, cancelId: 1 });
  if (r !== 0) return;
  for (const t of S.tabs.slice()) if (samePath(t.path, p) || norm(t.path).startsWith(norm(p) + norm(P.sep))) { t.dirty = false; await closeTab(t); }
  await api.fs.trash(p);
  await reloadTreesNow();
}

// ---------- enlaces ----------
hooks.wikiNames = () => {
  const seen = new Set(), out = [];
  for (const f of allFiles(isMarkdown)) { const n = baseNoExt(f); if (!seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push(n); } }
  return out;
};

hooks.openLink = async (link, from) => {
  if (link.url) {
    if (/^(https?:|mailto:)/i.test(link.url)) { window.open(link.url); return; }
    let target = link.url.split('#')[0];
    try { target = decodeURIComponent(target); } catch (e) { /* tal cual */ }
    const p = /^[a-zA-Z]:[\\/]/.test(target) ? target : P.resolve(P.dirname(from || ''), target);
    const st = await api.fs.stat(p);
    if (!st) { toast('No se encuentra ' + target); return; }
    if (st.isDir) addRoot(p); else if (isProse(p) || /\.(json|ya?ml|csv|js|ts|py|cs|html|css|xml)$/i.test(p)) openDoc(p); else api.showItem(p);
    return;
  }
  const name = link.wiki.toLowerCase();
  const all = allFiles(isMarkdown);
  const fromRoot = from ? rootOf(from) : null;
  const hit = all.filter(f => baseNoExt(f).toLowerCase() === name).sort((a, b) => (rootOf(a) === fromRoot ? -1 : 1))[0];
  if (hit) { openDoc(hit); return; }
  const r = await api.dialog.confirm({ message: 'No existe ningún documento llamado «' + link.wiki + '».', detail: '¿Quieres crearlo junto al documento actual?', buttons: ['Crear documento', 'Cancelar'], defaultId: 0, cancelId: 1 });
  if (r !== 0) return;
  const dir = from ? P.dirname(from) : S.roots[0];
  const p = await api.fs.create(dir, link.wiki + '.md', '# ' + link.wiki + '\n\n');
  await reloadTreesNow();
  openDoc(p);
};

function onReaderClick(e) {
  const a = e.target.closest('a');
  const edit = e.target.closest('[data-edit]');
  if (edit) { e.preventDefault(); S.mode = 'edit'; openDoc(edit.dataset.edit); return; }
  if (!a) return;
  if (a.dataset.chapter !== undefined) { e.preventDefault(); const c = $('chapter-' + a.dataset.chapter); if (c) c.scrollIntoView({ behavior: 'smooth' }); return; }
  const from = S.active && S.active.kind === 'doc' ? S.active.path : null;
  if (a.dataset.wiki) { e.preventDefault(); hooks.openLink({ wiki: a.dataset.wiki }, from || (a.closest('.chapter') && a.closest('.chapter').querySelector('[data-edit]').dataset.edit)); return; }
  if (a.dataset.local) { e.preventDefault(); hooks.openLink({ url: a.dataset.local }, from || (a.closest('.chapter') && a.closest('.chapter').querySelector('[data-edit]').dataset.edit)); return; }
  if (/^https?:/i.test(a.getAttribute('href') || '')) { e.preventDefault(); window.open(a.href); }
}

// ---------- búsqueda en carpeta ----------
function toggleSearch(show) {
  const panel = $('search-panel');
  const on = show !== undefined ? show : panel.hidden;
  panel.hidden = !on;
  $('btn-search').classList.toggle('on', on);
  renderSidebar();
  if (on) {
    const sel = S.active && S.active.kind === 'doc' && S.mode === 'edit' ? ed.view.state.sliceDoc(ed.view.state.selection.main.from, ed.view.state.selection.main.to) : '';
    if (sel && !sel.includes('\n') && sel.length < 80) $('search-input').value = sel;
    $('search-input').focus(); $('search-input').select();
  }
}

function searchOpts() { return { caseSensitive: $('opt-case').checked, wholeWord: $('opt-word').checked, regex: $('opt-regex').checked }; }

let lastResults = [];
async function runSearch() {
  const q = $('search-input').value;
  const out = $('search-results');
  out.innerHTML = '';
  $('search-summary').textContent = '';
  if (!q) return;
  if (!S.roots.length) { $('search-summary').textContent = 'Abre una carpeta para buscar.'; return; }
  await saveAll();
  $('search-summary').textContent = 'Buscando…';
  let res;
  try { res = await api.search.run(S.roots, q, searchOpts()); } catch (e) { $('search-summary').textContent = 'Búsqueda no válida'; return; }
  lastResults = res;
  const n = res.reduce((s, r) => s + r.matches.length, 0);
  $('search-summary').textContent = n ? formatNumber(n) + ' resultados en ' + res.length + ' documentos' : 'Sin resultados';
  for (const r of res) {
    const g = document.createElement('div');
    g.className = 'sr-group';
    const h = document.createElement('div');
    h.className = 'sr-file';
    h.innerHTML = icon('file', 14) + '<span></span><small></small>';
    h.querySelector('span').textContent = isMarkdown(r.path) ? baseNoExt(r.path) : P.basename(r.path);
    h.querySelector('small').textContent = r.matches.length;
    h.title = r.path;
    h.addEventListener('click', () => openDoc(r.path));
    g.appendChild(h);
    for (const m of r.matches) {
      const b = document.createElement('button');
      b.className = 'sr-hit';
      const start = m.col - m.offset;
      b.innerHTML = '<span class="ln">' + m.line + '</span><span class="tx">' + esc(m.text.slice(0, start)) + '<mark>' + esc(m.text.slice(start, start + m.len)) + '</mark>' + esc(m.text.slice(start + m.len)) + '</span>';
      b.addEventListener('click', () => openDoc(r.path, { line: m.line, col: m.col, len: m.len }));
      g.appendChild(b);
    }
    out.appendChild(g);
  }
}

async function replaceAll() {
  const q = $('search-input').value, rep = $('replace-input').value;
  if (!q) return;
  await runSearch();
  const n = lastResults.reduce((s, r) => s + r.matches.length, 0);
  if (!n) return;
  const r = await api.dialog.confirm({ type: 'warning', message: '¿Reemplazar ' + formatNumber(n) + ' coincidencias en ' + lastResults.length + ' documentos?', detail: '«' + q + '» → «' + rep + '»\nSe guarda una copia de cada documento antes de cambiarlo.', buttons: ['Reemplazar', 'Cancelar'], defaultId: 1, cancelId: 1 });
  if (r !== 0) return;
  await saveAll();
  const files = lastResults.map(x => x.path);
  const res = await api.search.replace(files, q, rep, searchOpts());
  for (const f of files) {
    const tab = findTab(f);
    if (tab) { const rr = await api.fs.read(f); if (tab === S.active) tab.state = ed.view.state; applyExternal(tab, rr.text); }
    try { const rr = await api.fs.read(f); S.words[f] = countWords(rr.text); } catch (e) { /* nada */ }
  }
  toast(formatNumber(res.count) + ' reemplazos en ' + res.changed + ' documentos');
  refreshCounts();
  runSearch();
}

// ---------- abrir rápido (Ctrl+P) ----------
function quickOpen() {
  const files = allFiles();
  const wrap = document.createElement('div');
  wrap.innerHTML = '<input type="text" class="qo-input" placeholder="Escribe parte del nombre…" spellcheck="false"><div class="qo-list"></div>';
  const input = wrap.querySelector('input'), list = wrap.querySelector('.qo-list');
  let sel = 0, shown = [];
  let close = null;
  const draw = () => {
    const q = input.value.toLowerCase().trim();
    const words = q.split(/\s+/).filter(Boolean);
    shown = files.filter(f => { const n = P.relative(rootOf(f) || '', f).toLowerCase(); return words.every(w => n.includes(w)); }).slice(0, 60);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = '';
    shown.forEach((f, i) => {
      const b = document.createElement('button');
      b.className = 'qo-item' + (i === sel ? ' sel' : '');
      b.innerHTML = '<span></span><small></small>';
      b.querySelector('span').textContent = isMarkdown(f) ? baseNoExt(f) : P.basename(f);
      b.querySelector('small').textContent = P.relative(rootOf(f) || '', P.dirname(f)) || P.basename(rootOf(f) || '');
      b.addEventListener('click', () => { close(); openDoc(f); });
      list.appendChild(b);
    });
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); draw(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
    if (e.key === 'Enter' && shown[sel]) { e.preventDefault(); const f = shown[sel]; close(); openDoc(f); }
  });
  close = openModal({ title: 'Abrir documento de la carpeta', body: wrap, buttons: [], wide: true });
  draw();
}

// ---------- versiones ----------
async function showVersions(p) {
  const list = await api.versions.list(p);
  const wrap = document.createElement('div');
  wrap.className = 'versions';
  if (!list.length) {
    wrap.innerHTML = '<p>Aún no hay copias de este documento. ValleRead guarda una copia la primera vez que lo cambias cada día.</p>';
    openModal({ title: 'Versiones anteriores', body: wrap, buttons: [{ label: 'Abrir carpeta de copias', action: c => { api.versions.openFolder(); c(); } }, { label: 'Cerrar', primary: true, action: c => c() }] });
    return;
  }
  wrap.innerHTML = '<div class="v-list"></div><pre class="v-preview"></pre>';
  const vl = wrap.querySelector('.v-list'), pre = wrap.querySelector('.v-preview');
  let chosen = null;
  const fmt = n => { const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})/.exec(n); return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : n; };
  list.forEach((v, i) => {
    const b = document.createElement('button');
    b.className = 'v-item';
    b.textContent = fmt(v.name);
    b.addEventListener('click', async () => {
      vl.querySelectorAll('.v-item').forEach(x => x.classList.remove('sel'));
      b.classList.add('sel');
      chosen = v;
      pre.textContent = await api.versions.read(v.path);
    });
    vl.appendChild(b);
    if (i === 0) setTimeout(() => b.click(), 0);
  });
  openModal({
    title: 'Versiones anteriores de «' + P.basename(p) + '»', body: wrap, wide: true,
    buttons: [
      { label: 'Abrir carpeta de copias', action: () => api.versions.openFolder() },
      { label: 'Cerrar', action: c => c() },
      { label: 'Restaurar esta versión', primary: true, action: async c => {
        if (!chosen) return;
        const text = await api.versions.read(chosen.path);
        const tab = await openDoc(p);
        c();
        if (S.mode !== 'edit') setMode('edit');
        ed.view.dispatch({ changes: { from: 0, to: ed.view.state.doc.length, insert: text }, userEvent: 'input' });
        toast('Versión restaurada. Puedes deshacerlo con Ctrl+Z.');
        if (tab) saveTab(tab);
      } }
    ]
  });
}

// ---------- ajustes ----------
function showSettings() {
  const st = S.settings;
  const wrap = document.createElement('div');
  wrap.className = 'settings';
  wrap.innerHTML = `
    <label class="field"><span>Tema</span><select id="set-theme"><option value="system">Como Windows</option><option value="light">Claro</option><option value="dark">Oscuro</option></select></label>
    <label class="field"><span>Letra de los documentos</span><select id="set-font"><option value="serif">Con serifa (tipo libro)</option><option value="sans">Sin serifa</option><option value="mono">Monoespaciada</option></select></label>
    <label class="field"><span>Tamaño de letra</span><select id="set-size"></select></label>
    <label class="field"><span>Ancho del texto</span><select id="set-width"><option value="narrow">Estrecho</option><option value="medium">Medio</option><option value="wide">Ancho</option><option value="full">Toda la ventana</option></select></label>
    <label class="field"><span>Objetivo de palabras al día (0 = sin objetivo)</span><input id="set-goal" type="number" min="0" step="100"></label>
    <label class="check"><input id="set-marks" type="checkbox"> Ver las marcas de Markdown (#, **, ==…) en la línea que editas</label>
    <label class="check"><input id="set-counts" type="checkbox"> Mostrar el número de palabras en el índice</label>
    <label class="check"><input id="set-updates" type="checkbox"> Avisar de versiones nuevas (una vez al día)</label>
    <p class="hint">Copias de seguridad: ValleRead guarda una copia de cada documento la primera vez que lo cambias cada día (las 60 últimas).</p>`;
  const sizeSel = wrap.querySelector('#set-size');
  for (let s = 13; s <= 26; s++) sizeSel.innerHTML += '<option value="' + s + '">' + s + ' px</option>';
  wrap.querySelector('#set-theme').value = st.theme || 'system';
  wrap.querySelector('#set-font').value = st.font || 'serif';
  sizeSel.value = String(st.fontSize || 17);
  wrap.querySelector('#set-width').value = st.lineWidth || 'medium';
  wrap.querySelector('#set-goal').value = st.dailyGoal || 0;
  wrap.querySelector('#set-counts').checked = st.showCounts !== false;
  wrap.querySelector('#set-marks').checked = !!st.showMarks;
  wrap.querySelector('#set-updates').checked = st.updateAuto !== false;
  const apply = async () => {
    await saveSettings({
      theme: wrap.querySelector('#set-theme').value,
      font: wrap.querySelector('#set-font').value,
      fontSize: +sizeSel.value,
      lineWidth: wrap.querySelector('#set-width').value,
      dailyGoal: Math.max(0, +wrap.querySelector('#set-goal').value || 0),
      showCounts: wrap.querySelector('#set-counts').checked,
      showMarks: wrap.querySelector('#set-marks').checked,
      updateAuto: wrap.querySelector('#set-updates').checked
    });
    applyTypography(); await applyTheme(); renderSidebar(); updateStatus();
    refreshEditor(ed.view); updateFormatBar();
    ed.view.requestMeasure();
  };
  wrap.addEventListener('change', apply);
  openModal({ title: 'Ajustes', body: wrap, buttons: [{ label: 'Abrir carpeta de copias', action: () => api.versions.openFolder() }, { label: 'Cerrar', primary: true, action: c => c() }] });
}

function showHelp() {
  openModal({
    title: 'Atajos de teclado', wide: true,
    body: '<table class="keys">' + [
      ['Ctrl+O', 'Abrir documento'], ['Ctrl+Mayús+O', 'Abrir carpeta'], ['Ctrl+P', 'Buscar un documento por su nombre'],
      ['Ctrl+N', 'Nuevo documento'], ['Ctrl+S', 'Guardar ahora (se guarda solo)'], ['Ctrl+W', 'Cerrar pestaña'],
      ['Ctrl+Tab', 'Siguiente pestaña'], ['Ctrl+E', 'Alternar Editar / Leer'], ['Ctrl+Mayús+F', 'Buscar y reemplazar en la carpeta'],
      ['Ctrl+F', 'Buscar y reemplazar en el documento'], ['Ctrl+Mayús+E', 'Mostrar u ocultar el esquema'], ['F11', 'Modo foco'],
      ['Ctrl+B / Ctrl+I', 'Negrita / cursiva (también en la barra de formato, encima del documento)'], ['Ctrl+Mayús+X', 'Tachado'],
      ['Ctrl+Mayús+H', 'Resaltar la selección o la línea con el último color (otra vez: quitarlo). Los colores, en la barra o con el clic derecho › Resaltar'],
      ['Ctrl+K', 'Poner o cambiar un enlace'], ['Ctrl+1, 2, 3 / Ctrl+0', 'Título de nivel 1, 2, 3 / texto normal'],
      ['Retroceso', 'Al principio de un título, una lista o una cita, la quita'],
      ['[[', 'Enlace a otro documento (con sugerencias)'], ['Ctrl+clic', 'Abrir un enlace mientras editas'], ['F2', 'Cambiar nombre del documento']
    ].map(r => '<tr><td><kbd>' + r[0] + '</kbd></td><td>' + r[1] + '</td></tr>').join('') + '</table>',
    buttons: [{ label: 'Cerrar', primary: true, action: c => c() }]
  });
}

// ---------- versión y actualizaciones ----------
let appVersion = '';
let updateInfo = null;     // versión más nueva encontrada
let onUpdateProgress = null;

function isNewer(a, b) {
  const p = v => String(v || '').replace(/^v/i, '').split('.').slice(0, 3).map(n => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

const cleanErr = e => String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function entryHtml(e, isNew) {
  return '<div class="about-entry"><h3>' + esc(e.version) + (e.title ? ' · ' + esc(e.title) : '') +
    (isNew ? '<span class="new">disponible</span>' : e.date ? '<small>' + esc(e.date) + '</small>' : '') + '</h3>' +
    '<ul>' + (e.items || []).map(i => '<li>' + esc(i) + '</li>').join('') + '</ul></div>';
}

// Descarga e instala la versión nueva: ValleRead guarda, se cierra y el instalador la vuelve a abrir
async function installUpdate(setStatus) {
  try { await saveAll(); } catch (e) { /* se guarda también al cerrar */ }
  setStatus('Descargando la ' + updateInfo.version + '…');
  onUpdateProgress = p => setStatus('Descargando la ' + updateInfo.version + '… ' + Math.round(p * 100) + ' %');
  try {
    await api.update.install();
    onUpdateProgress = null;
    setStatus('Instalando… ValleRead se cerrará y se volverá a abrir solo.');
    return true;
  } catch (e) {
    onUpdateProgress = null;
    setStatus('No se pudo actualizar: ' + cleanErr(e));
    return false;
  }
}

function showAbout(known, heading) {
  if (known && isNewer(known.version, appVersion)) updateInfo = known;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="about-head"><img src="../../assets/icon.png" alt=""><div><div class="about-name">ValleRead</div>' +
    '<div class="about-ver">Versión ' + esc(appVersion) + '</div></div></div>' +
    '<div class="about-box"><span class="ab-status"></span><button class="text-btn ab-action"></button></div>' +
    '<div class="about-list"></div>';
  const status = wrap.querySelector('.ab-status'), action = wrap.querySelector('.ab-action'), list = wrap.querySelector('.about-list');
  const setStatus = t => { status.textContent = t; };
  const render = () => {
    const avail = updateInfo && isNewer(updateInfo.version, appVersion);
    list.innerHTML = (avail ? entryHtml({ version: updateInfo.version, title: updateInfo.title, items: updateInfo.items.length ? updateInfo.items : ['Ver las novedades en GitHub.'] }, true) : '') +
      CHANGELOG.map(e => entryHtml(e, false)).join('');
    if (avail) {
      setStatus('Hay una versión nueva: la ' + updateInfo.version + '.');
      action.textContent = 'Instalar la ' + updateInfo.version;
      action.className = 'primary-btn ab-action';
      action.onclick = async () => { action.disabled = true; if (!(await installUpdate(setStatus))) action.disabled = false; };
    } else {
      action.textContent = 'Buscar actualizaciones';
      action.className = 'text-btn ab-action';
      action.onclick = check;
    }
  };
  const check = async () => {
    action.disabled = true;
    setStatus('Buscando…');
    try {
      const r = await api.update.check();
      if (r.newer) { updateInfo = r.info; render(); }
      else setStatus('Tienes la última versión.');
    } catch (e) { setStatus('No se pudo comprobar: ' + cleanErr(e)); }
    action.disabled = false;
  };
  setStatus(heading || 'Tienes la versión ' + appVersion + '.');
  render();
  openModal({
    title: heading ? 'Novedades' : 'Acerca de ValleRead', wide: true, body: wrap,
    buttons: [
      { label: 'Todas las versiones en GitHub', action: () => window.open('https://github.com/jvallecillos-arbitrade/valleread/releases') },
      { label: 'Cerrar', primary: true, action: c => c() }
    ]
  });
}

// aviso arriba cuando la comprobación diaria encuentra una versión nueva
function showUpdateBar(info) {
  updateInfo = info;
  const bar = $('update-bar');
  bar.hidden = false;
  bar.innerHTML = '<span class="ub-text">Hay una versión nueva de ValleRead: <b>' + esc(info.version) + '</b>' + (info.title ? ' · ' + esc(info.title) : '') + '</span>' +
    '<button class="text-btn" id="ub-notes">Novedades</button><button class="primary-btn" id="ub-install">Instalar y reiniciar</button>' +
    '<button class="tab-close" id="ub-close" title="Más tarde"></button>';
  $('ub-close').innerHTML = icon('x', 14);
  const text = bar.querySelector('.ub-text');
  $('ub-notes').onclick = () => showAbout(info);
  $('ub-close').onclick = () => { bar.hidden = true; };
  $('ub-install').onclick = async () => {
    $('ub-install').disabled = true;
    if (!(await installUpdate(t => { text.textContent = t; }))) $('ub-install').disabled = false;
  };
}

// la primera vez que se abre una versión nueva, sus novedades
async function whatsNewOnce() {
  const st = S.settings;
  const from = st.updateFrom || (st.lastVersion && st.lastVersion !== appVersion ? st.lastVersion : null);
  if (st.lastVersion !== appVersion || st.updateFrom) await saveSettings({ lastVersion: appVersion, updateFrom: null });
  if (from && isNewer(appVersion, from)) showAbout(null, '¡Actualizado a la ' + appVersion + '!');
}

// ---------- foco y paneles ----------
function toggleFocus() { document.body.classList.toggle('focus'); ed.view.requestMeasure(); }
function toggleOutline() { saveSettings({ showOutline: S.settings.showOutline === false }); applyTypography(); }

function setupResizer(id, cssVar, key, sign, min, max) {
  const el = $(id);
  el.addEventListener('mousedown', e => {
    e.preventDefault();
    const start = e.clientX;
    const startW = parseInt(getComputedStyle(document.documentElement).getPropertyValue(cssVar), 10);
    document.body.classList.add('resizing');
    const move = ev => {
      const w = Math.max(min, Math.min(max, startW + sign * (ev.clientX - start)));
      document.documentElement.style.setProperty(cssVar, w + 'px');
    };
    const up = () => {
      document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
      saveSettings({ [key]: parseInt(getComputedStyle(document.documentElement).getPropertyValue(cssVar), 10) });
    };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  });
}

// ---------- teclado ----------
function onKey(e) {
  const k = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (document.querySelector('.modal-back')) return;
  if (mod && e.shiftKey && k === 'o') { e.preventDefault(); openFolderDialog(); }
  else if (mod && !e.shiftKey && k === 'o') { e.preventDefault(); openFileDialog(); }
  else if (mod && k === 'p') { e.preventDefault(); quickOpen(); }
  else if (mod && !e.shiftKey && k === 'n') { e.preventDefault(); newDoc(); }
  else if (mod && k === 's') { e.preventDefault(); saveAll(); }
  else if (mod && k === 'w') { e.preventDefault(); if (S.active) closeTab(S.active); }
  else if (mod && k === 'tab') { e.preventDefault(); if (S.tabs.length > 1) { const i = S.tabs.indexOf(S.active); activate(S.tabs[(i + (e.shiftKey ? -1 : 1) + S.tabs.length) % S.tabs.length]); } }
  else if (mod && e.shiftKey && k === 'f') { e.preventDefault(); toggleSearch(true); }
  else if (mod && e.shiftKey && k === 'e') { e.preventDefault(); toggleOutline(); }
  else if (mod && !e.shiftKey && k === 'e') { e.preventDefault(); if (S.active && S.active.kind === 'doc') setMode(S.mode === 'edit' ? 'read' : 'edit'); }
  else if (mod && k === ',') { e.preventDefault(); showSettings(); }
  else if (k === 'f11') { e.preventDefault(); toggleFocus(); }
  else if (k === 'f1') { e.preventDefault(); showHelp(); }
  else if (k === 'f2' && S.active && S.active.kind === 'doc') { e.preventDefault(); renamePath(S.active.path); }
  else if (k === 'escape') {
    closeMenus();
    if (document.body.classList.contains('focus')) document.body.classList.remove('focus');
    else if (!$('search-panel').hidden && document.activeElement && document.activeElement.closest('#search-panel')) toggleSearch(false);
  }
}

// ---------- arranque ----------
async function init() {
  S.settings = await api.settings.get();
  S.roots = (S.settings.roots || []).slice();
  S.expanded = new Set(S.settings.expanded || []);
  applyTypography();
  await applyTheme();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

  ed = createEditor($('editor'), { onChange: onEditorChange, onCursor: onEditorCursor });
  ed.view.contentDOM.addEventListener('blur', () => { const t = S.active; if (t && t.dirty) saveTab(t); });

  // botones
  $('btn-open-folder').innerHTML = icon('folderOpen'); $('btn-open-file').innerHTML = icon('file'); $('btn-new-file').innerHTML = icon('filePlus');
  $('btn-search').innerHTML = icon('search');
  buildFormatBar();
  $('btn-outline').innerHTML = icon('outline', 16); $('btn-focus').innerHTML = icon('focus', 16); $('btn-settings').innerHTML = icon('settings', 16);
  $('btn-open-folder').onclick = openFolderDialog; $('btn-open-folder-2').onclick = openFolderDialog; $('btn-welcome-folder').onclick = openFolderDialog;
  $('btn-open-file').onclick = openFileDialog; $('btn-welcome-file').onclick = openFileDialog;
  $('btn-new-file').onclick = () => newDoc();
  $('btn-search').onclick = () => toggleSearch();
  $('btn-mode').onclick = () => { if (S.active && S.active.kind === 'doc') setMode(S.mode === 'edit' ? 'read' : 'edit'); };
  $('btn-outline').onclick = toggleOutline;
  $('btn-focus').onclick = toggleFocus;
  $('btn-theme').onclick = async () => { const dark = document.documentElement.dataset.theme === 'dark'; await saveSettings({ theme: dark ? 'light' : 'dark' }); applyTheme(); };
  $('btn-settings').onclick = e => showMenu(e.clientX - 200, e.clientY - 210, [
    { label: 'Ajustes…', action: showSettings },
    { label: 'Atajos de teclado', action: showHelp },
    { label: 'Abrir carpeta de copias', action: () => api.versions.openFolder() },
    { sep: true },
    { label: 'Buscar actualizaciones…', action: () => showAbout(updateInfo) },
    { label: 'Acerca de ValleRead y novedades', action: () => showAbout(updateInfo) }
  ]);
  $('search-input').addEventListener('keydown', e => { if (e.key === 'Enter') runSearch(); });
  ['opt-case', 'opt-word', 'opt-regex'].forEach(id => $(id).addEventListener('change', () => { if ($('search-input').value) runSearch(); }));
  $('btn-replace-all').onclick = replaceAll;
  $('reader').addEventListener('click', onReaderClick);
  $('reader').addEventListener('dblclick', () => { if (S.active && S.active.kind === 'doc') setMode('edit'); });
  $('reader').addEventListener('scroll', debounce(() => { if (S.active) S.active.scroll = $('reader').scrollTop; }, 200));
  document.addEventListener('keydown', onKey);
  document.addEventListener('mousedown', e => { if (!e.target.closest('.ctx-menu')) closeMenus(); });
  window.addEventListener('blur', () => { closeMenus(); saveAll(); });
  setupResizer('resizer-left', '--side-w', 'sideWidth', 1, 180, 520);
  setupResizer('resizer-right', '--outline-w', 'outlineWidth', -1, 160, 420);

  // arrastrar y soltar
  document.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  document.addEventListener('drop', async e => {
    e.preventDefault();
    for (const f of e.dataTransfer.files) { const p = api.pathForFile(f); if (p) await openPath(p); }
  });

  api.on('fs:changed', onFsChanged);
  api.on('update:available', info => showUpdateBar(info));
  api.on('update:progress', p => { if (onUpdateProgress) onUpdateProgress(p); });
  appVersion = await api.version();
  api.on('app:open-path', p => openPath(p));
  api.on('edit:highlight', onHighlightMenu);
  api.on('app:before-close', async () => {
    try { await saveAll(); persistTabs(); await api.settings.set({ openTabs: S.settings.openTabs, activeTab: S.settings.activeTab }); } catch (e) { /* cerrar igualmente */ }
    api.canClose();
  });

  // carpetas y pestañas anteriores
  const okRoots = [];
  for (const r of S.roots) if (await api.fs.stat(r)) okRoots.push(r);
  S.roots = okRoots;
  for (const r of S.roots) await loadTree(r);
  api.watch(S.roots);
  renderSidebar();

  const initial = await api.initialFile();
  const prevTabs = S.settings.openTabs || [], prevActive = S.settings.activeTab;
  for (const t of prevTabs) {
    if (!(await api.fs.stat(t.path))) continue;
    if (t.kind === 'book') S.tabs.push({ kind: 'book', path: t.path, scroll: 0 });
    else {
      try {
        const r = await api.fs.read(t.path);
        S.tabs.push({ kind: 'doc', path: t.path, state: ed.makeState(t.path, r.text), dirty: false, savedText: r.text, mtime: r.mtime, scroll: 0 });
        S.words[t.path] = countWords(r.text);
      } catch (e) { /* omitida */ }
    }
  }
  if (initial) await openPath(initial);
  else {
    const act = prevActive && S.tabs.find(t => t.kind === prevActive.kind && samePath(t.path, prevActive.path));
    activate(act || S.tabs[0] || null);
  }
  render();
  whatsNewOnce();
}

init();

// para las pruebas automáticas (VALLEREAD_TEST)
window.__vr = { S, openPath, openDoc, setMode, openBook, toggleSearch, saveSettings, applyTheme, showSettings, quickOpen, showAbout, showUpdateBar, get ed() { return ed; },
  search: async q => { toggleSearch(true); $('search-input').value = q; await runSearch(); } };
