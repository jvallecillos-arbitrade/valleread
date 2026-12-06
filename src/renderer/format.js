// Órdenes de formato para la barra de edición: negrita, cursiva, tachado, títulos, listas, cita, enlaces
// y quitar formato. Trabajan sobre el Markdown con el árbol de sintaxis, para que quien escribe no tenga
// que ver ni teclear las marcas.
import { EditorSelection, Transaction } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { findHighlights } from './highlight.js';

const INLINE = {
  strong: { node: 'StrongEmphasis', markNode: 'EmphasisMark', mark: '**' },
  em: { node: 'Emphasis', markNode: 'EmphasisMark', mark: '*' },
  strike: { node: 'Strikethrough', markNode: 'StrikethroughMark', mark: '~~' },
  code: { node: 'InlineCode', markNode: 'CodeMark', mark: '`' }
};
const INLINE_NODES = { StrongEmphasis: 'EmphasisMark', Emphasis: 'EmphasisMark', Strikethrough: 'StrikethroughMark', InlineCode: 'CodeMark' };

// marcas de bloque al principio de la línea: sangría y citas, y después título o lista
const BLOCK = /^(\s*(?:>\s?)*\s*)(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;

export function inCode(state, pos) {
  return /Code|HTMLBlock|Comment/.test(syntaxTree(state).resolveInner(pos, 1).name);
}

// { lead, mark, kind: 'p'|'h1'…'h6'|'ul'|'ol'|'task', quote, end } de una línea
export function lineKind(text) {
  if (HR.test(text)) return { lead: '', mark: '', kind: 'hr', quote: false, end: 0 };
  const m = BLOCK.exec(text);
  const lead = m[1], mark = m[2] || '';
  let kind = 'p';
  if (mark[0] === '#') kind = 'h' + /^#+/.exec(mark)[0].length;
  else if (/\[[ xX]\]/.test(mark)) kind = 'task';
  else if (/^[-*+]/.test(mark)) kind = 'ul';
  else if (mark) kind = 'ol';
  return { lead, mark, kind, quote: lead.indexOf('>') >= 0, end: lead.length + mark.length };
}

// longitud de las marcas de bloque que el modo sencillo oculta (el cursor no se queda antes de ellas)
export function blockPrefixLen(text) {
  const k = lineKind(text);
  if (k.kind === 'hr') return 0;
  return k.mark || k.quote ? k.end : 0;
}

function enclosing(state, from, to, name) {
  const tree = syntaxTree(state);
  for (const side of [1, -1]) {
    for (let n = tree.resolveInner(from, side); n; n = n.parent) {
      if (n.name === name && n.from <= from && n.to >= to) return n;
    }
  }
  return null;
}

function linesOf(state, r) {
  const out = [];
  const a = state.doc.lineAt(r.from).number, b = state.doc.lineAt(r.to).number;
  for (let i = a; i <= b; i++) {
    const line = state.doc.line(i);
    if (i === b && i > a && r.to === line.from) break;   // selección que acaba justo al principio de una línea
    out.push(line);
  }
  return out;
}

function dispatch(view, changes, selFor) {
  if (!changes.length) return false;
  changes.sort((x, y) => x.from - y.from || (x.to || x.from) - (y.to || y.from));
  const cs = view.state.changes(changes);
  const sel = selFor(cs);
  view.dispatch({ changes: cs, selection: sel, scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

// ---------- negrita, cursiva, tachado, código ----------
export function toggleInline(view, kind) {
  const { state } = view;
  const spec = INLINE[kind];
  const changes = [], sels = [];
  for (const r of state.selection.ranges) {
    const n = enclosing(state, r.from, r.to, spec.node);
    if (n) {
      const marks = n.node.getChildren(spec.markNode);
      if (marks.length >= 2) {
        const a = marks[0], b = marks[marks.length - 1];
        changes.push({ from: a.from, to: a.to }, { from: b.from, to: b.to });
        sels.push({ map: r });
        continue;
      }
    }
    let segs = [];
    if (r.empty) {
      const w = state.wordAt(r.head);
      if (w && !inCode(state, w.from)) segs.push([w.from, w.to]);
      else {
        changes.push({ from: r.head, insert: spec.mark + spec.mark });
        sels.push({ at: r.head, off: spec.mark.length });
        continue;
      }
    } else {
      for (const line of linesOf(state, r)) {
        let a = Math.max(r.from, line.from), b = Math.min(r.to, line.to);
        a = Math.max(a, line.from + blockPrefixLen(line.text));
        while (a < b && /\s/.test(state.doc.sliceString(a, a + 1))) a++;
        while (b > a && /\s/.test(state.doc.sliceString(b - 1, b))) b--;
        if (a < b) segs.push([a, b]);
      }
    }
    if (!segs.length) { sels.push({ map: r }); continue; }
    for (const [a, b] of segs) {
      // lo que ya tenga ese formato dentro se deja sin él, para no anidarlo
      syntaxTree(state).iterate({ from: a, to: b, enter: node => {
        if (node.name === spec.node && node.from >= a && node.to <= b) {
          const marks = node.node.getChildren(spec.markNode);
          if (marks.length >= 2) { changes.push({ from: marks[0].from, to: marks[0].to }, { from: marks[marks.length - 1].from, to: marks[marks.length - 1].to }); return false; }
        }
      } });
      changes.push({ from: a, insert: spec.mark }, { from: b, insert: spec.mark });
    }
    sels.push(r.empty ? { map: r } : { from: segs[0][0], to: segs[segs.length - 1][1] });
  }
  return dispatch(view, changes, cs => EditorSelection.create(sels.map(s => {
    if (s.map) return EditorSelection.range(cs.mapPos(s.map.anchor, 1), cs.mapPos(s.map.head, 1));
    if (s.at != null) return EditorSelection.cursor(cs.mapPos(s.at, -1) + s.off);
    return EditorSelection.range(cs.mapPos(s.from, 1), cs.mapPos(s.to, -1));
  }), state.selection.mainIndex));
}

// ---------- títulos y listas ----------
// kind: 'p' (texto normal), 'h1'…'h3', 'ul', 'ol', 'task'. Si todas las líneas ya lo tienen, vuelven a texto normal.
export function setBlock(view, kind) {
  const { state } = view;
  const lines = [];
  const seen = new Set();
  for (const r of state.selection.ranges) for (const l of linesOf(state, r)) if (!seen.has(l.number)) { seen.add(l.number); lines.push(l); }
  lines.sort((a, b) => a.number - b.number);
  const target = lines.filter(l => l.text.trim()).length && lines.every(l => !l.text.trim() || lineKind(l.text).kind === kind) ? 'p' : kind;
  const skipEmpty = lines.length > 1;
  // la numeración sigue la de la lista de encima
  let num = 1;
  const prev = lines[0].number > 1 ? state.doc.line(lines[0].number - 1).text : '';
  const pm = /^\s*(?:>\s?)*\s*(\d+)[.)]\s/.exec(prev);
  if (pm) num = +pm[1] + 1;
  const changes = [];
  for (const l of lines) {
    if (skipEmpty && !l.text.trim()) continue;
    if (inCode(state, l.from)) continue;
    const k = lineKind(l.text);
    if (k.kind === 'hr') continue;
    let lead = k.lead;
    let mark = '';
    if (target[0] === 'h') { mark = '#'.repeat(+target[1]) + ' '; lead = lead.replace(/^\s+/, ''); }
    else if (target === 'ul') mark = '- ';
    else if (target === 'task') mark = '- [ ] ';
    else if (target === 'ol') mark = (num++) + '. ';
    else lead = k.quote ? lead : lead.replace(/^\s+/, '');
    if (lead + mark !== l.text.slice(0, k.end)) changes.push({ from: l.from, to: l.from + k.end, insert: lead + mark });
  }
  return dispatch(view, changes, cs => state.selection.map(cs, 1));
}

export function toggleQuote(view) {
  const { state } = view;
  const r0 = state.selection.main;
  const lines = linesOf(state, r0).filter(l => !inCode(state, l.from));
  if (!lines.length) return false;
  const full = lines.filter(l => l.text.trim());
  const all = full.length && full.every(l => /^\s*>/.test(l.text));
  const changes = [];
  for (const l of lines) {
    if (all) {
      const m = /^(\s*)>\s?/.exec(l.text);
      if (m) changes.push({ from: l.from + m[1].length, to: l.from + m[0].length });
    } else if (!/^\s*>/.test(l.text)) {
      changes.push({ from: l.from, insert: l.text.trim() ? '> ' : '>' });
    }
  }
  return dispatch(view, changes, cs => state.selection.map(cs, 1));
}

// Retroceso al principio del texto de un título, lista o cita: quita esa marca (como en un procesador de textos)
export function backspaceBlock(view) {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty || state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(r.head);
  if (inCode(state, line.from)) return false;
  const k = lineKind(line.text);
  if (k.kind === 'hr' || !(k.mark || k.quote) || r.head - line.from !== k.end) return false;
  let change;
  if (k.mark) change = { from: line.from + k.lead.length, to: line.from + k.end };
  else { const m = /^(\s*)>\s?/.exec(line.text); change = { from: line.from + m[1].length, to: line.from + m[0].length }; }
  view.dispatch({ changes: change, selection: { anchor: change.from }, userEvent: 'delete.format' });
  return true;
}

// ---------- quitar formato ----------
// Quita negrita, cursiva, tachado, código y resaltados de la selección (sin selección, de la línea).
export function clearFormat(view) {
  const { state } = view;
  const dels = [];
  for (const r0 of state.selection.ranges) {
    const r = r0.empty ? state.doc.lineAt(r0.head) : r0;
    syntaxTree(state).iterate({ from: r.from, to: r.to, enter: node => {
      const mk = INLINE_NODES[node.name];
      if (mk && node.to > r.from && node.from < r.to) {
        const marks = node.node.getChildren(mk);
        if (marks.length >= 2) { dels.push([marks[0].from, marks[0].to], [marks[marks.length - 1].from, marks[marks.length - 1].to]); }
      }
      if (/^(FencedCode|CodeBlock|HTMLBlock)$/.test(node.name)) return false;
    } });
    for (const line of linesOf(state, r)) {
      for (const h of findHighlights(line.text)) {
        const a = line.from + h.from, b = line.from + h.to;
        if (b <= r.from || a >= r.to || inCode(state, a)) continue;
        dels.push([a, line.from + h.innerFrom], [line.from + h.innerTo, b]);
      }
    }
  }
  dels.sort((x, y) => x[0] - y[0]);
  const changes = [];
  let end = -1;
  for (const [a, b] of dels) { if (a >= end) { changes.push({ from: a, to: b }); end = b; } }
  return dispatch(view, changes, cs => state.selection.map(cs, 1));
}

// ---------- enlaces ----------
export function linkAtCursor(state) {
  const r = state.selection.main;
  const n = enclosing(state, r.from, r.to, 'Link');
  if (!n) return null;
  const marks = n.node.getChildren('LinkMark');
  const url = n.node.getChild('URL');
  if (marks.length < 2 || !url || state.sliceDoc(marks[0].from, marks[0].to) !== '[') return null;
  return { from: n.from, to: n.to, text: state.sliceDoc(marks[0].to, marks[1].from), url: state.sliceDoc(url.from, url.to).replace(/^<|>$/g, '') };
}

export function selectedText(state) {
  const r = state.selection.main;
  if (!r.empty) return state.sliceDoc(r.from, r.to);
  const w = state.wordAt(r.head);
  return w ? state.sliceDoc(w.from, w.to) : '';
}

// Pone o cambia el enlace de la selección. url vacía = quitar el enlace y dejar el texto.
export function setLink(view, text, url) {
  const { state } = view;
  const cur = linkAtCursor(state);
  const r = state.selection.main;
  let from, to;
  if (cur) { from = cur.from; to = cur.to; }
  else if (!r.empty) { from = r.from; to = r.to; }
  else { const w = state.wordAt(r.head); from = w ? w.from : r.head; to = w ? w.to : r.head; }
  const t = (text || '').replace(/\n/g, ' ').trim() || url || '';
  if (!t) return false;
  const u = (url || '').trim();
  const insert = u ? '[' + t.replace(/([\[\]])/g, '\\$1') + '](' + (/[\s()<>]/.test(u) ? '<' + u.replace(/[<>]/g, '') + '>' : u) + ')' : t;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input.format' });
  return true;
}

// ---------- borrar sin dejar marcas sueltas ----------
// Tramos con formato (marca de apertura, texto, marca de cierre) que tocan [a, b]: resaltados, negrita,
// cursiva, tachado, código, enlaces y [[ ]].
function spansIn(state, a, b) {
  const out = [];
  syntaxTree(state).iterate({ from: Math.max(0, a - 1), to: Math.min(state.doc.length, b + 1), enter: n => {
    const mk = INLINE_NODES[n.name];
    if (mk) {
      const m = n.node.getChildren(mk);
      if (m.length >= 2) out.push({ from: n.from, innerFrom: m[0].to, innerTo: m[m.length - 1].from, to: n.to });
    } else if (n.name === 'Link') {
      const m = n.node.getChildren('LinkMark');
      if (m.length >= 2 && state.sliceDoc(m[0].from, m[0].to) === '[') out.push({ from: n.from, innerFrom: m[0].to, innerTo: m[1].from, to: n.to });
    } else if (/^(FencedCode|CodeBlock|HTMLBlock)$/.test(n.name)) return false;
  } });
  const la = state.doc.lineAt(a).number, lb = state.doc.lineAt(b).number;
  for (let i = la; i <= lb; i++) {
    const line = state.doc.line(i);
    for (const h of findHighlights(line.text)) {
      if (!inCode(state, line.from + h.from)) out.push({ from: line.from + h.from, innerFrom: line.from + h.innerFrom, innerTo: line.from + h.innerTo, to: line.from + h.to });
    }
    const re = /\[\[([^\[\]\n]+?)\]\]/g;
    let m;
    while ((m = re.exec(line.text))) {
      const f = line.from + m.index;
      if (!inCode(state, f)) out.push({ from: f, innerFrom: f + 2, innerTo: f + m[0].length - 2, to: f + m[0].length });
    }
  }
  return out;
}

function mergeIntervals(list) {
  list.sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of list) {
    if (b <= a) continue;
    if (out.length && a <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], b);
    else out.push([a, b]);
  }
  return out;
}

function subtractIntervals(list, cut) {
  let out = list;
  for (const [c, d] of cut) {
    const next = [];
    for (const [a, b] of out) {
      if (d <= a || c >= b) { next.push([a, b]); continue; }
      if (a < c) next.push([a, c]);
      if (d < b) next.push([d, b]);
    }
    out = next;
  }
  return out;
}

// Filtro de las ediciones del usuario en el modo sencillo (las marcas no se ven). Si un borrado coge solo
// una de las dos marcas de un formato, esa marca se conserva y el formato sigue en lo que queda; si se
// queda sin texto, se borra entero. Así nunca aparece un «<mark…>» o un «**» suelto.
export function protectMarks(tr) {
  if (!tr.docChanged || tr.isUserEvent('input.format') || tr.isUserEvent('delete.format') ||
      !(tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('move'))) return tr;
  const st = tr.startState;
  let dels = [], keep = [], inserts = [], changed = false, firstA = null, firstIns = null, firstLen = 0;
  tr.changes.iterChanges((a, b, fromB, toB, ins) => {
    const text = ins.toString();
    if (firstA == null) firstA = a;
    if (a === b) { inserts.push({ at: a, text }); if (firstIns == null && text) { firstIns = a; firstLen = text.length; } return; }
    let insAt = a;
    const myKeep = [];
    dels.push([a, b]);
    for (const s of spansIn(st, a, b)) {
      if (s.to <= a || s.from >= b) continue;
      const ovO = a < s.innerFrom && b > s.from, ovC = a < s.to && b > s.innerTo;
      if (ovO && ovC) { if (a > s.from || b < s.to) { dels.push([s.from, s.to]); changed = true; } continue; }
      const innerGone = a <= s.innerFrom && b >= s.innerTo;
      const insInside = text && a >= s.innerFrom && a <= s.innerTo;
      if (innerGone && !insInside) { dels.push([s.from, s.to]); changed = true; continue; }
      // los espacios que quedan junto a la marca conservada van fuera: «==hola ==» o «** hola**» no valen
      if (ovO) {
        myKeep.push([s.from, s.innerFrom]);
        const rest = st.sliceDoc(b, s.innerTo), sp = /^\s*/.exec(rest)[0].length;
        if (sp && sp < rest.length) { dels.push([b, b + sp]); inserts.push({ at: s.from, text: rest.slice(0, sp) }); }
      }
      if (ovC) {
        myKeep.push([s.innerTo, s.to]);
        const rest = st.sliceDoc(s.innerFrom, a), sp = /\s*$/.exec(rest)[0].length;
        if (!text && sp && sp < rest.length) { dels.push([a - sp, a]); inserts.push({ at: s.to, text: rest.slice(rest.length - sp) }); }
      }
    }
    if (myKeep.length) changed = true;
    for (const k of myKeep) if (insAt > k[0] && insAt < k[1]) insAt = k[0];
    keep.push(...myKeep);
    inserts.push({ at: insAt, text });
    if (firstIns == null && text) { firstIns = insAt; firstLen = text.length; }
  });
  if (!changed) return tr;
  const pieces = subtractIntervals(mergeIntervals(dels), keep);
  const changes = pieces.map(([a, b]) => ({ from: a, to: b, insert: '' }));
  for (const i of inserts) {
    if (!i.text) continue;
    const inside = pieces.find(([a, b]) => i.at > a && i.at < b);
    const at = inside ? inside[0] : i.at;
    const p = changes.find(c => c.from === at && c.to > c.from) || changes.find(c => c.to === at && c.to > c.from);
    if (p) p.insert += i.text;
    else changes.push({ from: at, insert: i.text });
  }
  changes.sort((x, y) => x.from - y.from);
  const cs = st.changes(changes);
  let selection;
  if (st.selection.ranges.length === 1) selection = EditorSelection.cursor(firstIns != null ? cs.mapPos(firstIns, -1) + firstLen : cs.mapPos(firstA, -1));
  else selection = st.selection.map(cs, 1);
  return { changes: cs, selection, effects: tr.effects, scrollIntoView: tr.scrollIntoView, annotations: Transaction.userEvent.of(tr.annotation(Transaction.userEvent)) };
}

// ---------- estado para la barra ----------
export function formatAt(state) {
  const r = state.selection.main;
  const line = state.doc.lineAt(r.head);
  const out = { strong: false, em: false, strike: false, code: false, link: false, block: 'p', quote: false, hl: null, codeBlock: false };
  const k = lineKind(line.text);
  out.block = k.kind === 'hr' ? 'p' : k.kind;
  out.quote = k.quote;
  const tree = syntaxTree(state);
  const pos = r.empty ? r.head : r.from;
  for (let n = tree.resolveInner(pos, r.empty ? -1 : 1); n; n = n.parent) {
    if (n.name === 'StrongEmphasis') out.strong = true;
    else if (n.name === 'Emphasis') out.em = true;
    else if (n.name === 'Strikethrough') out.strike = true;
    else if (n.name === 'InlineCode') out.code = true;
    else if (n.name === 'Link') out.link = true;
    else if (/^(FencedCode|CodeBlock)$/.test(n.name)) out.codeBlock = true;
  }
  if (out.codeBlock) out.block = 'p';
  const p = pos - line.from;
  for (const h of findHighlights(line.text)) if (h.innerFrom <= p && p <= h.innerTo && !inCode(state, line.from + h.from)) { out.hl = h.color; break; }
  return out;
}
