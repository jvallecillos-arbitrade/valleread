// Resaltado de texto en colores (para revisar).
// Amarillo se escribe ==texto==, la marca más extendida (Obsidian, Typora…). Los demás colores van con
// <mark class="verde">texto</mark>, que otros programas enseñan al menos como resaltado normal.
// Un resaltado no pasa de una línea del archivo (Markdown no lo permite entre párrafos).
import { EditorSelection } from '@codemirror/state';

export const COLORS = [
  { id: 'amarillo', label: 'Amarillo' },
  { id: 'verde', label: 'Verde' },
  { id: 'azul', label: 'Azul' },
  { id: 'rojo', label: 'Rojo' },
  { id: 'morado', label: 'Morado' }
];
export const COLOR_IDS = COLORS.map(c => c.id);

export const openMark = c => c === 'amarillo' ? '==' : '<mark class="' + c + '">';
export const closeMark = c => c === 'amarillo' ? '==' : '</mark>';

const RE_EQ = /(^|[^=])==(?=[^\s=])(.*?[^\s=])==(?!=)/g;
const RE_TAG = new RegExp('<mark(?: class="(' + COLOR_IDS.join('|') + ')")?>(.+?)</mark>', 'g');

// Resaltados de una línea: { from, to, innerFrom, innerTo, color } en posiciones de la línea
export function findHighlights(text) {
  const out = [];
  let m;
  RE_TAG.lastIndex = 0;
  while ((m = RE_TAG.exec(text))) {
    const color = m[1] || 'amarillo';
    const innerFrom = m.index + m[0].indexOf('>') + 1;
    out.push({ from: m.index, to: m.index + m[0].length, innerFrom, innerTo: innerFrom + m[2].length, color });
  }
  RE_EQ.lastIndex = 0;
  while ((m = RE_EQ.exec(text))) {
    const from = m.index + m[1].length, to = m.index + m[0].length;
    if (out.some(h => from < h.to && to > h.from)) continue;
    out.push({ from, to, innerFrom: from + 2, innerTo: to - 2, color: 'amarillo' });
  }
  return out.sort((a, b) => a.from - b.from);
}

// marcas de Markdown al principio de la línea, que quedan fuera del resaltado: # , > , - , 1. , - [ ]
const PREFIX = /^(\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+))*\s*/;

function stripMarks(text, hs, base) {
  // quita las marcas de los resaltados hs (posiciones de línea) dentro de text, que empieza en base
  let out = '', pos = base;
  for (const h of hs) {
    out += text.slice(pos - base, h.from - base) + text.slice(h.innerFrom - base, h.innerTo - base);
    pos = h.to;
  }
  return out + text.slice(pos - base);
}

// Cambio para una línea. color null = quitar; toggle = si ya tiene ese color, se quita.
// a, b: lo seleccionado (posiciones de la línea); c: el cursor si no hay selección.
// Devuelve { from, to, insert, sel: [desde, hasta], cursor } (sel y cursor, dentro de lo insertado) o null.
function editLine(text, a, b, color, toggle, inCode) {
  const hs = findHighlights(text).filter(h => !inCode(h.from));
  const c = a === b ? a : null;
  // posición del cursor dentro del texto nuevo, quitando las marcas de hs que queden antes
  const cursorIn = (from, stripped, openLen) => {
    if (c == null || c < from) return null;
    let off = c - from;
    for (const h of stripped) {
      if (c >= h.to) off -= (h.innerFrom - h.from) + (h.to - h.innerTo);
      else if (c > h.innerFrom) off -= h.innerFrom - h.from;
      else if (c > h.from) off -= c - h.from;
    }
    return off + openLen;
  };
  const inside = hs.find(h => a < b ? h.from <= a && b <= h.to : h.from <= a && a <= h.to);
  if (inside) {
    const inner = text.slice(inside.innerFrom, inside.innerTo);
    const unwrap = !color || (toggle && inside.color === color);
    const o = unwrap ? '' : openMark(color);
    return { from: inside.from, to: inside.to, insert: o + inner + (unwrap ? '' : closeMark(color)),
      sel: [o.length, o.length + inner.length], cursor: cursorIn(inside.from, [inside], o.length) };
  }
  const pre = (PREFIX.exec(text) || [''])[0].length;
  if (a === b) { a = pre; b = text.length; }
  a = Math.max(a, pre);
  // los resaltados a medio coger se cogen enteros
  for (const h of hs) {
    if (h.from < a && a < h.to) a = h.from;
    if (h.from < b && b < h.to) b = h.to;
  }
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  if (a >= b) return null;
  const within = hs.filter(h => h.from >= a && h.to <= b);
  if (!color && !within.length) return null;
  const plain = stripMarks(text.slice(a, b), within, a);
  const o = color ? openMark(color) : '';
  let cur = cursorIn(a, within, o.length);
  if (cur != null && c > b) cur = null;
  return { from: a, to: b, insert: o + plain + (color ? closeMark(color) : ''), sel: [o.length, o.length + plain.length], cursor: cur };
}

// Resalta (o quita el resaltado de) la selección; sin selección, la línea del cursor entera.
export function highlight(view, color, toggle, inCode) {
  const { state } = view;
  const doc = state.doc;
  const isCode = inCode || (() => false);
  const changes = [], sels = [];
  let delta = 0;
  const done = new Set();
  for (const r of state.selection.ranges) {
    const la = doc.lineAt(r.from).number, lb = doc.lineAt(r.to).number;
    let first = null, last = null, cursor = null;
    for (let n = la; n <= lb; n++) {
      if (done.has(n)) continue;
      done.add(n);
      const line = doc.line(n);
      const a = n === la ? r.from - line.from : 0;
      const b = n === lb ? r.to - line.from : line.length;
      if (!r.empty && a === b) continue;   // selección que acaba justo al principio de la línea
      const e = editLine(line.text, a, b, color, toggle, p => isCode(line.from + p));
      if (!e) continue;
      changes.push({ from: line.from + e.from, to: line.from + e.to, insert: e.insert });
      const at = line.from + e.from + delta;
      if (first == null) first = at + e.sel[0];
      last = at + e.sel[1];
      if (e.cursor != null) cursor = at + e.cursor;
      delta += e.insert.length - (e.to - e.from);
    }
    sels.push(r.empty ? (cursor == null ? null : EditorSelection.cursor(cursor)) : (first == null ? null : EditorSelection.range(first, last)));
  }
  if (!changes.length) return false;
  const cs = state.changes(changes);
  const ranges = state.selection.ranges.map((r, i) => sels[i] || EditorSelection.range(cs.mapPos(r.anchor, 1), cs.mapPos(r.head, 1)));
  view.dispatch({ changes: cs, selection: EditorSelection.create(ranges, state.selection.mainIndex), scrollIntoView: true, userEvent: 'input.format' });
  return true;
}
