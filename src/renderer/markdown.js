// Vista de lectura: convierte Markdown en HTML, cuenta palabras
import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';
import { resolveSrc } from './editor.js';

const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: false }).use(taskLists, { enabled: false });

// [[Nombre]] o [[Nombre|texto]] → enlace interno
md.inline.ruler.before('link', 'wikilink', (state, silent) => {
  const src = state.src, pos = state.pos;
  if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false;
  const end = src.indexOf(']]', pos + 2);
  if (end < 0) return false;
  const inner = src.slice(pos + 2, end);
  if (!inner || /[\[\]\n]/.test(inner)) return false;
  if (!silent) {
    const parts = inner.split('|');
    const tok = state.push('wikilink', '', 0);
    tok.meta = { target: parts[0].trim(), label: (parts[1] || parts[0]).trim() };
  }
  state.pos = end + 2;
  return true;
});
md.renderer.rules.wikilink = (tokens, idx) => {
  const m = tokens[idx].meta;
  return '<a class="wikilink" href="#" data-wiki="' + md.utils.escapeHtml(m.target) + '">' + md.utils.escapeHtml(m.label) + '</a>';
};

// los títulos llevan un id para poder saltar desde el esquema
md.renderer.rules.heading_open = (tokens, idx, opts, env, self) => {
  env.h = (env.h || 0) + 1;
  tokens[idx].attrSet('id', (env.prefix || 'h') + '-' + env.h);
  return self.renderToken(tokens, idx, opts);
};

const defaultImage = md.renderer.rules.image;
md.renderer.rules.image = (tokens, idx, opts, env, self) => {
  const tok = tokens[idx];
  tok.attrSet('src', resolveSrc(tok.attrGet('src'), env.file));
  return defaultImage(tokens, idx, opts, env, self);
};

const defaultLinkOpen = md.renderer.rules.link_open || ((tokens, idx, opts, env, self) => self.renderToken(tokens, idx, opts));
md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
  const href = tokens[idx].attrGet('href') || '';
  if (!/^(https?:|mailto:|#)/i.test(href)) { tokens[idx].attrSet('data-local', href); tokens[idx].attrSet('href', '#'); }
  return defaultLinkOpen(tokens, idx, opts, env, self);
};

export function renderMarkdown(text, file, prefix) {
  return md.render(text, { file, prefix: prefix || 'h' });
}

export function renderPlain(text) {
  return '<pre class="plain">' + md.utils.escapeHtml(text) + '</pre>';
}

export function countWords(text) {
  const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~\[\]()!|-]+/g, ' ');
  const m = clean.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu);
  return m ? m.length : 0;
}

export function formatNumber(n) { return n.toLocaleString('es-ES'); }
