'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('api', {
  settings: { get: () => inv('settings:get'), set: patch => inv('settings:set', patch) },
  theme: { set: t => inv('theme:set', t), isDark: () => inv('theme:isDark') },
  dialog: {
    openFolder: () => inv('dialog:openFolder'),
    openFile: () => inv('dialog:openFile'),
    confirm: opts => inv('dialog:confirm', opts)
  },
  fs: {
    tree: root => inv('fs:tree', root),
    stat: p => inv('fs:stat', p),
    read: p => inv('fs:read', p),
    write: (p, text) => inv('fs:write', p, text),
    create: (dir, name, content) => inv('fs:create', dir, name, content),
    mkdir: (dir, name) => inv('fs:mkdir', dir, name),
    rename: (from, toName) => inv('fs:rename', from, toName),
    trash: p => inv('fs:trash', p),
    countWords: files => inv('fs:countWords', files),
    readMany: files => inv('fs:readMany', files)
  },
  search: {
    run: (roots, q, opts) => inv('search:run', roots, q, opts),
    replace: (files, q, r, opts) => inv('search:replace', files, q, r, opts)
  },
  watch: roots => inv('watch:set', roots),
  versions: { list: p => inv('versions:list', p), read: p => inv('versions:read', p), openFolder: () => inv('shell:openVersions') },
  showItem: p => inv('shell:showItem', p),
  pathForFile: f => { try { return webUtils.getPathForFile(f); } catch (e) { return null; } },
  initialFile: () => inv('app:initialFile'),
  version: () => inv('app:version'),
  update: { check: () => inv('update:check'), install: () => inv('update:install') },
  on: (ch, fn) => {
    const allowed = ['fs:changed', 'app:open-path', 'app:before-close', 'update:available', 'update:progress', 'edit:highlight'];
    if (allowed.includes(ch)) ipcRenderer.on(ch, (e, data) => fn(data));
  },
  canClose: () => ipcRenderer.send('app:can-close'),
  // para el menú del clic derecho: si el editor tiene un Markdown y el último color de resaltado
  editorInfo: info => ipcRenderer.send('editor:info', info),
  path: {
    join: (...a) => path.join(...a),
    dirname: p => path.dirname(p),
    basename: (p, ext) => path.basename(p, ext),
    extname: p => path.extname(p),
    relative: (a, b) => path.relative(a, b),
    sep: path.sep,
    resolve: (...a) => path.resolve(...a),
    toFileUrl: p => pathToFileURL(p).href
  }
});
