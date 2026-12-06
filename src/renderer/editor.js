// Editor de ValleRead: CodeMirror 6 con «edición híbrida» para Markdown.
// Las marcas (#, **, [](), ==, etc.) se ocultan y el texto se ve formateado. En el modo sencillo (el normal)
// se ocultan siempre y el cursor salta por encima de ellas; con «Ver marcas» se enseñan en la línea del cursor.
import { EditorState, Compartment, Facet, EditorSelection, StateEffect, RangeSet, Prec, findClusterBreak } from '@codemirror/state';
import { EditorView, keymap, Decoration, ViewPlugin, WidgetType, drawSelection, dropCursor } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { syntaxTree, ensureSyntaxTree, HighlightStyle, syntaxHighlighting, indentOnInput, bracketMatching, LanguageDescription } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches, search } from '@codemirror/search';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { tags as t } from '@lezer/highlight';
import { findHighlights, highlight } from './highlight.js';
import { toggleInline, setBlock, backspaceBlock, blockPrefixLen, inCode, editFilter, pendingTail } from './format.js';

const P = window.api.path;

export const docPath = Facet.define({ combine: v => v[0] || null });
export const hooks = { openLink: null, wikiNames: () => [], highlightColor: () => 'amarillo', showMarks: () => false, askLink: null };
export const refreshMarks = StateEffect.define();
export function refreshEditor(view) { view.dispatch({ effects: refreshMarks.of(null) }); }

const MD_EXT = ['.md', '.markdown', '.mdown', '.mkd'];
const PROSE_EXT = MD_EXT.concat(['.txt', '.text', '']);
export function isMarkdown(p) { return MD_EXT.includes(P.extname(p).toLowerCase()); }
export function isProse(p) { return PROSE_EXT.includes(P.extname(p).toLowerCase()); }

// ---------- estilos de resaltado ----------
const mdHighlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, class: 'tok-link' },
  { tag: t.url, class: 'tok-url' },
  { tag: t.monospace, class: 'tok-code' },
  { tag: t.processingInstruction, class: 'tok-mark' },
  { tag: t.quote, class: 'tok-quote' },
  { tag: t.contentSeparator, class: 'tok-mark' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier], class: 'tok-keyword' },
  { tag: [t.string, t.special(t.string), t.regexp], class: 'tok-string' },
  { tag: [t.comment, t.lineComment, t.blockComment], class: 'tok-comment' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 'tok-number' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: 'tok-fn' },
  { tag: [t.typeName, t.className, t.namespace], class: 'tok-type' },
  { tag: [t.propertyName, t.attributeName], class: 'tok-prop' },
  { tag: [t.tagName], class: 'tok-tag' },
  { tag: t.meta, class: 'tok-comment' }
]);

// ---------- widgets ----------
class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement('span'); s.className = 'cm-bullet'; s.textContent = '•'; return s; }
}

class CheckboxWidget extends WidgetType {
  constructor(checked, pos) { super(); this.checked = checked; this.pos = pos; }
  eq(o) { return o.checked === this.checked && o.pos === this.pos; }
  toDOM(view) {
    const c = document.createElement('input');
    c.type = 'checkbox'; c.className = 'cm-task'; c.checked = this.checked;
    c.addEventListener('mousedown', e => {
      e.preventDefault();
      const from = this.pos + 1;
      view.dispatch({ changes: { from, to: from + 1, insert: this.checked ? ' ' : 'x' } });
    });
    return c;
  }
  ignoreEvent() { return true; }
}

class ImageWidget extends WidgetType {
  constructor(src, alt) { super(); this.src = src; this.alt = alt; }
  eq(o) { return o.src === this.src; }
  toDOM() {
    const w = document.createElement('span');
    w.className = 'cm-image-wrap';
    const img = document.createElement('img');
    img.src = this.src; img.alt = this.alt; img.className = 'cm-image';
    img.onerror = () => { w.textContent = '🖼 ' + (this.alt || 'imagen no encontrada'); w.className = 'cm-image-missing'; };
    w.appendChild(img);
    return w;
  }
}

export function resolveSrc(src, file) {
  if (!src) return '';
  if (/^(https?:|data:|file:)/i.test(src)) return src;
  let s = src;
  try { s = decodeURIComponent(src); } catch (e) { /* tal cual */ }
  const base = file ? P.dirname(file) : '';
  return P.toFileUrl(/^[a-zA-Z]:[\\/]/.test(s) ? s : P.resolve(base, s));
}

const HIDE = Decoration.replace({});
const lineDeco = cls => Decoration.line({ class: cls });

function buildDecorations(view) {
  const { state } = view;
  const doc = state.doc;
  const active = new Set();
  if (view.hasFocus && hooks.showMarks()) {
    for (const r of state.selection.ranges) {
      const a = doc.lineAt(r.from).number, b = doc.lineAt(r.to).number;
      for (let i = a; i <= b; i++) active.add(i);
    }
  }
  const isActive = pos => active.has(doc.lineAt(pos).number);
  const file = state.facet(docPath);
  const decos = [], atoms = [];
  const hide = (a, b) => { const r = HIDE.range(a, b); decos.push(r); atoms.push(r); };
  const rep = (deco, a, b) => { const r = deco.range(a, b); decos.push(r); atoms.push(r); };
  const lineClass = (from, to, cls) => {
    const a = doc.lineAt(from).number, b = doc.lineAt(Math.max(from, to - 1)).number;
    for (let i = a; i <= b; i++) decos.push(lineDeco(cls).range(doc.line(i).from));
  };
  const hideWithSpace = (from, to) => {
    const next = doc.sliceString(to, to + 1);
    hide(from, next === ' ' ? to + 1 : to);
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter: node => {
        const name = node.name;
        let m;
        if ((m = /^ATXHeading(\d)$/.exec(name))) { lineClass(node.from, node.to, 'cm-h cm-h' + m[1]); return; }
        if ((m = /^SetextHeading(\d)$/.exec(name))) { decos.push(lineDeco('cm-h cm-h' + m[1]).range(doc.lineAt(node.from).from)); return; }
        switch (name) {
          case 'HeaderMark':
            if (node.node.parent && /^ATX/.test(node.node.parent.name) && !isActive(node.from)) hideWithSpace(node.from, node.to);
            break;
          case 'EmphasisMark':
          case 'StrikethroughMark':
            if (!isActive(node.from)) hide(node.from, node.to);
            break;
          case 'CodeMark':
            if (node.node.parent && node.node.parent.name === 'InlineCode' && !isActive(node.from)) hide(node.from, node.to);
            break;
          case 'Link': {
            if (isActive(node.from)) break;
            const marks = [];
            for (let c = node.node.firstChild; c; c = c.nextSibling) if (c.name === 'LinkMark') marks.push(c);
            if (marks.length >= 2 && doc.sliceString(marks[0].from, marks[0].to) === '[') {
              hide(marks[0].from, marks[0].to);
              hide(marks[1].from, node.to);
              decos.push(Decoration.mark({ class: 'cm-link-text' }).range(marks[0].to, marks[1].from));
            }
            break;
          }
          case 'Image': {
            if (isActive(node.from)) break;
            const urlNode = node.node.getChild('URL');
            if (!urlNode) break;
            const text = doc.sliceString(node.from, node.to);
            const alt = (/^!\[([^\]]*)\]/.exec(text) || [])[1] || '';
            const src = resolveSrc(doc.sliceString(urlNode.from, urlNode.to).replace(/^<|>$/g, ''), file);
            rep(Decoration.replace({ widget: new ImageWidget(src, alt) }), node.from, node.to);
            return false;
          }
          case 'TaskMarker':
            if (!isActive(node.from)) {
              const checked = /x/i.test(doc.sliceString(node.from, node.to));
              rep(Decoration.replace({ widget: new CheckboxWidget(checked, node.from) }), node.from, node.to);
              if (checked) {
                const line = doc.lineAt(node.from);
                if (node.to + 1 < line.to) decos.push(Decoration.mark({ class: 'cm-task-done' }).range(node.to + 1, line.to));
              }
            }
            break;
          case 'ListMark': {
            if (isActive(node.from)) break;
            const ch = doc.sliceString(node.from, node.to);
            const item = node.node.parent;
            const isTask = item && item.getChild('Task');
            if (isTask) hideWithSpace(node.from, node.to);
            else if (ch === '-' || ch === '*' || ch === '+') rep(Decoration.replace({ widget: new BulletWidget() }), node.from, node.to);
            break;
          }
          case 'Blockquote':
            lineClass(node.from, node.to, 'cm-quote');
            break;
          case 'QuoteMark':
            if (!isActive(node.from)) hideWithSpace(node.from, node.to);
            break;
          case 'HorizontalRule':
            if (!isActive(node.from)) { lineClass(node.from, node.to, 'cm-hr'); hide(node.from, node.to); }
            break;
          case 'FencedCode':
          case 'CodeBlock':
            lineClass(node.from, node.to, 'cm-codeblock');
            decos.push(lineDeco('cm-codeblock-first').range(doc.lineAt(node.from).from));
            decos.push(lineDeco('cm-codeblock-last').range(doc.lineAt(Math.max(node.from, node.to - 1)).from));
            return false;
          case 'Table':
            lineClass(node.from, node.to, 'cm-table');
            return false;
          case 'HTMLBlock':
          case 'CommentBlock':
            lineClass(node.from, node.to, 'cm-htmlblock');
            return false;
        }
      }
    });

    // enlaces internos [[Nombre]]
    const text = doc.sliceString(from, to);
    const re = /\[\[([^\[\]\n]+?)\]\]/g;
    let mm;
    while ((mm = re.exec(text))) {
      const a = from + mm.index, b = a + mm[0].length;
      const inner = syntaxTree(state).resolveInner(a, 1);
      if (/Code/.test(inner.name)) continue;
      if (!isActive(a)) {
        hide(a, a + 2);
        hide(b - 2, b);
      }
      decos.push(Decoration.mark({ class: 'cm-wikilink' }).range(a + 2, b - 2));
    }

    // resaltados ==texto== y <mark class="color">texto</mark>
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      if (line.text.indexOf('==') >= 0 || line.text.indexOf('<mark') >= 0) {
        for (const h of findHighlights(line.text)) {
          if (inCode(state, line.from + h.from)) continue;
          const a = line.from + h.from, b = line.from + h.to;
          if (isActive(a)) {
            decos.push(HL_TAG.range(a, line.from + h.innerFrom));
            decos.push(HL_TAG.range(line.from + h.innerTo, b));
          } else {
            hide(a, line.from + h.innerFrom);
            hide(line.from + h.innerTo, b);
          }
          if (h.innerTo > h.innerFrom) decos.push(hlDeco(h.color).range(line.from + h.innerFrom, line.from + h.innerTo));
        }
      }
      pos = line.to + 1;
    }
  }
  return { decos: Decoration.set(decos, true), atoms: RangeSet.of(atoms, true) };
}

const HL_TAG = Decoration.mark({ class: 'cm-hl-tag' });
const hlDecos = {};
const hlDeco = c => hlDecos[c] || (hlDecos[c] = Decoration.mark({ class: 'cm-hl cm-hl-' + c }));

// resaltar con un color; color null = quitar el resaltado. toggle: si ya tiene ese color, se quita
export function highlightSelection(view, color, toggle) {
  return highlight(view, color, toggle, pos => inCode(view.state, pos));
}

const hybrid = ViewPlugin.fromClass(class {
  constructor(view) { this.build(view); }
  build(view) { const r = buildDecorations(view); this.decorations = r.decos; this.atoms = r.atoms; }
  update(u) {
    if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || syntaxTree(u.startState) !== syntaxTree(u.state) ||
        u.transactions.some(tr => tr.effects.some(e => e.is(refreshMarks))))
      this.build(u.view);
  }
}, { decorations: v => v.decorations });

// En el modo sencillo el cursor salta las marcas ocultas como si fueran un solo carácter...
const atomic = EditorView.atomicRanges.of(view => {
  const p = view.plugin(hybrid);
  return p && !hooks.showMarks() ? p.atoms : RangeSet.empty;
});

// ...y no se queda delante de las marcas de un título, una lista o una cita (escribiría antes de ellas)
const snapPrefix = EditorState.transactionFilter.of(tr => {
  if (!tr.selection || hooks.showMarks()) return tr;
  const st = tr.state, sel = tr.selection;
  let changed = false;
  const ranges = sel.ranges.map(r => {
    if (!r.empty) return r;
    const line = st.doc.lineAt(r.head);
    const pre = blockPrefixLen(line.text);
    if (pre && r.head - line.from < pre && !inCode(st, line.from)) { changed = true; return EditorSelection.cursor(line.from + pre); }
    return r;
  });
  return changed ? [tr, { selection: EditorSelection.create(ranges, sel.mainIndex), sequential: true }] : tr;
});

// Borrar un trozo que coge solo el principio o el final de un formato no deja la otra marca a la vista, y un
// espacio o un Intro al final de un formato tampoco (ver smartTyping)
const keepMarks = [pendingTail, EditorState.transactionFilter.of(tr => hooks.showMarks() ? tr : editFilter(tr))];

// Borrar junto a una marca oculta borra la letra de al lado, no la marca (que dejaría el resto a la vista).
// Si el formato se queda vacío, se quita entero.
function hiddenAt(view, pos, forward) {
  const p = view.plugin(hybrid);
  if (!p) return null;
  let found = null;
  p.atoms.between(Math.max(0, pos - 1), pos + 1, (from, to) => {
    if (to > from && (forward ? from === pos : to === pos)) { found = { from, to }; return false; }
  });
  return found;
}

function deleteVisible(view, forward) {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty || state.selection.ranges.length > 1) return false;
  let p = r.head, h, skipped = false;
  while ((h = hiddenAt(view, p, forward))) { p = forward ? h.to : h.from; skipped = true; }
  if (!skipped || (forward ? p >= state.doc.length : p <= 0)) return false;
  const line = state.doc.lineAt(p);
  let q;
  if (forward) q = p >= line.to ? p + 1 : line.from + findClusterBreak(line.text, p - line.from, true);
  else q = p <= line.from ? p - 1 : line.from + findClusterBreak(line.text, p - line.from, false);
  let a = Math.min(p, q), b = Math.max(p, q);
  const before = hiddenAt(view, a, false), after = hiddenAt(view, b, true);
  if (before && after && state.doc.lineAt(before.from).number === state.doc.lineAt(after.to).number) { a = before.from; b = after.to; }
  view.dispatch({ changes: { from: a, to: b }, selection: { anchor: a }, scrollIntoView: true, userEvent: forward ? 'delete.forward' : 'delete.backward' });
  return true;
}

const simpleKeys = Prec.highest(keymap.of([
  { key: 'Backspace', run: view => !hooks.showMarks() && (backspaceBlock(view) || deleteVisible(view, false)) },
  { key: 'Delete', run: view => !hooks.showMarks() && deleteVisible(view, true) }
]));

// ---------- enlaces ----------
function linkAt(view, pos) {
  const line = view.state.doc.lineAt(pos);
  const re = /\[\[([^\[\]\n]+?)\]\]/g;
  let m;
  while ((m = re.exec(line.text))) {
    const a = line.from + m.index, b = a + m[0].length;
    if (pos >= a && pos <= b) return { wiki: m[1].split('|')[0].trim() };
  }
  let node = syntaxTree(view.state).resolveInner(pos, 1);
  for (let n = node; n; n = n.parent) {
    if (n.name === 'Link' || n.name === 'Image') {
      const u = n.getChild('URL');
      if (u) return { url: view.state.sliceDoc(u.from, u.to).replace(/^<|>$/g, '') };
    }
    if (n.name === 'URL' || n.name === 'Autolink') return { url: view.state.sliceDoc(n.from, n.to).replace(/^<|>$/g, '') };
  }
  return null;
}

const linkClicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (e.button !== 0) return false;
    const target = e.target;
    const plainLink = target && target.closest && target.closest('.cm-link-text, .cm-wikilink') && !view.hasFocus;
    if (!(e.ctrlKey || e.metaKey) && !plainLink) return false;
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos == null) return false;
    const l = linkAt(view, pos);
    if (!l || !hooks.openLink) return false;
    e.preventDefault();
    hooks.openLink(l, view.state.facet(docPath));
    return true;
  }
});

// ---------- autocompletar [[ ]] ----------
function wikiComplete(ctx) {
  const m = ctx.matchBefore(/\[\[[^\]\n]*/);
  if (!m) return null;
  const names = hooks.wikiNames();
  return {
    from: m.from + 2,
    options: names.map(n => ({ label: n, type: 'text', apply: (view, c, from, to) => {
      const after = view.state.sliceDoc(to, to + 2);
      view.dispatch({ changes: { from, to: after === ']]' ? to + 2 : to, insert: n + ']]' }, selection: { anchor: from + n.length + 2 } });
    } })),
    validFor: /^[^\]\n]*$/
  };
}

// ---------- atajos de formato ----------
function insertLink(view) {
  if (hooks.askLink) { hooks.askLink(view); return true; }
  const r = view.state.selection.main;
  const text = view.state.sliceDoc(r.from, r.to) || 'texto';
  view.dispatch({ changes: { from: r.from, to: r.to, insert: '[' + text + '](url)' }, selection: { anchor: r.from + text.length + 3, head: r.from + text.length + 6 } });
  return true;
}

const mdKeys = keymap.of([
  { key: 'Mod-b', run: view => toggleInline(view, 'strong') || true },
  { key: 'Mod-i', run: view => toggleInline(view, 'em') || true },
  { key: 'Mod-k', run: insertLink },
  { key: 'Mod-Shift-x', run: view => toggleInline(view, 'strike') || true },
  { key: 'Mod-Shift-h', run: view => { highlightSelection(view, hooks.highlightColor(), true); return true; } },
  { key: 'Mod-`', run: view => toggleInline(view, 'code') || true },
  { key: 'Mod-0', run: view => setBlock(view, 'p') || true },
  { key: 'Mod-1', run: view => setBlock(view, 'h1') || true },
  { key: 'Mod-2', run: view => setBlock(view, 'h2') || true },
  { key: 'Mod-3', run: view => setBlock(view, 'h3') || true }
]);

const phrases = EditorState.phrases.of({
  'Find': 'Buscar', 'Replace': 'Reemplazar', 'next': 'siguiente', 'previous': 'anterior', 'all': 'todos',
  'match case': 'mayúsculas', 'regexp': 'expresión regular', 'by word': 'palabra completa',
  'replace': 'reemplazar', 'replace all': 'reemplazar todo', 'close': 'cerrar',
  'current match': 'coincidencia actual', 'on line': 'en la línea', 'Go to line': 'Ir a la línea', 'go': 'ir',
  'replaced match on line $': 'reemplazada en la línea $', 'replaced $ matches': '$ reemplazos'
});

// ---------- creación ----------
export function createEditor(parent, callbacks) {
  const language = new Compartment();
  const view = new EditorView({ parent, state: EditorState.create({ doc: '' }) });

  function makeState(path, text, selection) {
    const md = isMarkdown(path), prose = isProse(path);
    const exts = [
      docPath.of(path),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      EditorView.lineWrapping,
      search({ top: true }),
      highlightSelectionMatches(),
      phrases,
      language.of(md ? markdown({ base: markdownLanguage, codeLanguages: languages }) : []),
      md ? [hybrid, atomic, snapPrefix, keepMarks, simpleKeys, syntaxHighlighting(mdHighlight), autocompletion({ override: [wikiComplete], icons: false }), mdKeys, linkClicks] : [syntaxHighlighting(mdHighlight), bracketMatching(), closeBrackets()],
      keymap.of([].concat(md ? [] : closeBracketsKeymap, defaultKeymap, searchKeymap, historyKeymap, completionKeymap, [indentWithTab])),
      EditorView.contentAttributes.of({ spellcheck: prose ? 'true' : 'false', lang: 'es', autocorrect: 'on' }),
      EditorView.editorAttributes.of({ class: md ? 'is-md' : prose ? 'is-prose' : 'is-code' }),
      EditorView.updateListener.of(u => {
        if (u.docChanged) callbacks.onChange(u);
        if (u.docChanged || u.selectionSet) callbacks.onCursor(u);
      })
    ];
    const st = EditorState.create({ doc: text, extensions: exts, selection });
    if (!md && !prose) {
      const desc = LanguageDescription.matchFilename(languages, P.basename(path));
      if (desc) desc.load().then(sup => { if (view.state.facet(docPath) === path) view.dispatch({ effects: language.reconfigure(sup) }); });
    }
    return st;
  }

  return { view, makeState };
}

// Cambia el contenido conservando el cursor: reemplaza solo el tramo distinto
export function replaceKeepingCursor(view, text) {
  const old = view.state.doc.toString();
  if (old === text) return;
  let a = 0;
  const max = Math.min(old.length, text.length);
  while (a < max && old.charCodeAt(a) === text.charCodeAt(a)) a++;
  let b = 0;
  while (b < max - a && old.charCodeAt(old.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
  view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, userEvent: 'external' });
}

// Títulos del documento para el esquema
export function headingsOf(state) {
  const out = [];
  const tree = ensureSyntaxTree(state, state.doc.length, 300) || syntaxTree(state);
  tree.iterate({
    enter: node => {
      const m = /^(ATX|Setext)Heading(\d)$/.exec(node.name);
      if (m) {
        const line = state.doc.lineAt(node.from);
        const text = line.text.replace(/^#{1,6}\s*/, '').replace(/\s*#+\s*$/, '').replace(/[*_`]/g, '');
        out.push({ level: +m[2], text: text || '(sin título)', pos: line.from });
        return false;
      }
      if (node.name === 'FencedCode' || node.name === 'CodeBlock') return false;
    }
  });
  return out;
}
