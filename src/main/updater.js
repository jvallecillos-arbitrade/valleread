'use strict';
// Versiones nuevas: se pregunta a la API pública de GitHub por la última versión publicada,
// se descarga su instalador (ValleRead-Setup-x.y.z.exe) y se lanza al cerrar la app.
// Solo se manda un User-Agent «ValleRead/<versión>»: nada del equipo ni del usuario.
const { app, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const REPO = 'jvallecillos-arbitrade/valleread';
const API = 'https://api.github.com/repos/' + REPO + '/releases/latest';
const DAY = 20 * 60 * 60 * 1000; // «una vez al día», con margen

function parts(v) { return String(v || '').replace(/^v/i, '').split(/[.\-+]/).slice(0, 3).map(n => parseInt(n, 10) || 0); }

function isNewer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] > y[i]; }
  return false;
}

function headers() { return { 'User-Agent': 'ValleRead/' + app.getVersion(), 'Accept': 'application/vnd.github+json' }; }

// las líneas «- …» de las notas de la versión
function notesToItems(body) {
  return String(body || '').split(/\r?\n/).map(l => l.trim()).filter(l => /^[-*] /.test(l))
    .map(l => l.slice(2).replace(/\*\*/g, '').trim()).filter(Boolean).slice(0, 20);
}

async function latest() {
  const r = await net.fetch(API, { headers: headers() });
  if (r.status === 404) throw new Error('No hay ninguna versión publicada.');
  if (!r.ok) throw new Error('GitHub respondió ' + r.status + '.');
  const j = await r.json();
  const asset = (j.assets || []).find(a => /^ValleRead[-. ]Setup[-. ].*\.exe$/i.test(a.name));
  return {
    version: String(j.tag_name || '').replace(/^v/i, ''),
    title: String(j.name || '').replace(/^ValleRead\s+[\d.]+\s*[·:\-–]?\s*/i, ''),
    items: notesToItems(j.body),
    page: j.html_url || 'https://github.com/' + REPO + '/releases/latest',
    url: asset ? asset.browser_download_url : null,
    size: asset ? asset.size : 0
  };
}

// solo devuelve algo si hay una versión más nueva que esta
async function check() {
  const info = await latest();
  return isNewer(info.version, app.getVersion()) ? info : null;
}

function allowedUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && (x.hostname === 'github.com' || x.hostname.endsWith('.githubusercontent.com'));
  } catch (e) { return false; }
}

// descarga el instalador a %TEMP%\ValleRead actualización y comprueba que sea el que dice GitHub
async function download(info, onProgress) {
  if (!info || !info.url || !allowedUrl(info.url)) throw new Error('La versión publicada no trae el instalador.');
  const dir = path.join(os.tmpdir(), 'ValleRead actualización');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'ValleRead-Setup-' + info.version.replace(/[^\d.]/g, '') + '.exe');
  const r = await net.fetch(info.url, { headers: { 'User-Agent': headers()['User-Agent'] } });
  if (!r.ok || !r.body) throw new Error('No se pudo descargar (' + r.status + ').');
  if (r.url && !allowedUrl(r.url)) throw new Error('La descarga llevó a un sitio inesperado.');
  const total = info.size || parseInt(r.headers.get('content-length') || '0', 10);
  const out = fs.createWriteStream(file);
  const reader = r.body.getReader();
  let got = 0, last = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (total && got > total + 1024) throw new Error('La descarga es más grande de lo esperado.');
      if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
      if (onProgress && total && Date.now() - last > 150) { last = Date.now(); onProgress(got / total); }
    }
  } finally {
    await new Promise(res => out.end(res));
  }
  const st = fs.statSync(file);
  const head = Buffer.alloc(2);
  const fd = fs.openSync(file, 'r'); fs.readSync(fd, head, 0, 2, 0); fs.closeSync(fd);
  if ((info.size && st.size !== info.size) || st.size < 1024 * 1024 || head.toString('latin1') !== 'MZ') {
    try { fs.unlinkSync(file); } catch (e) { /* nada */ }
    throw new Error('El instalador descargado no está completo.');
  }
  if (onProgress) onProgress(1);
  return file;
}

// borra instaladores de actualizaciones anteriores
function cleanOld() {
  try {
    const dir = path.join(os.tmpdir(), 'ValleRead actualización');
    for (const n of fs.readdirSync(dir)) {
      const f = path.join(dir, n);
      if (Date.now() - fs.statSync(f).mtimeMs > 2 * DAY) fs.unlinkSync(f);
    }
  } catch (e) { /* no hay carpeta */ }
}

module.exports = { latest, check, download, isNewer, cleanOld, DAY };
