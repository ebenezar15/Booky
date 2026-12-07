// Review → Paragraphs: suggests where long paragraphs could split, where a new speaker should start a new
// paragraph, and which very short paragraphs could be joined — then applies the change with one click.
import { h, icon, btn, clear, add, toast } from './dom.js';
import { state, touch } from '../core/store.js';
import { orderedElements, displayTitle, ELEMENT_TYPES, fillPlaceholders } from '../core/model.js';
import { paragraphAdvice, paragraphStats } from '../lang/paragraphs.js';
import { getEditor } from './editor-view.js';
import { withEditor } from './feedback-actions.js';

const SKIP = new Set(['toc', 'index', 'blank', 'copyright', 'title', 'half-title', 'also-by', 'dedication', 'epigraph']);
const dismissed = new Set();
const undoStack = [];

/** The prose paragraphs of a chapter, in order: top-level <p> and quoted <p>, not verse, captions or scene breaks. */
export function proseParagraphs(root) {
  // (":scope" selectors don't match inside a document fragment, so walk the children)
  return [...root.children].flatMap((n) => (n.tagName === 'P' ? [n] : n.tagName === 'BLOCKQUOTE' ? [...n.children].filter((c) => c.tagName === 'P') : []))
    .filter((p) => !/\bps-(verse|caption|subtitle|centered|letter|scene)\b/.test(p.className) && !p.closest('[data-type="scene-break"]'));
}

const parse = (html) => { const t = document.createElement('template'); t.innerHTML = html || ''; return t.content; };
const serialize = (frag) => { const d = document.createElement('div'); d.appendChild(frag.cloneNode(true)); return d.innerHTML; };

/** A DOM position for a text offset inside an element. */
function pointAt(root, offset) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n = 0;
  while (w.nextNode()) {
    const len = w.currentNode.data.length;
    if (n + len >= offset) return { node: w.currentNode, offset: offset - n };
    n += len;
  }
  return null;
}

/** Split paragraph #index of a chapter's HTML at a text offset, keeping inline formatting on both sides. */
export function splitParagraphHtml(html, index, at) {
  const frag = parse(html);
  const p = proseParagraphs(frag)[index];
  if (!p) return null;
  const pt = pointAt(p, at);
  if (!pt) return null;
  const r = document.createRange();
  r.setStart(pt.node, pt.offset);
  r.setEndAfter(p.lastChild);
  const tail = r.extractContents();
  const np = document.createElement('p');
  np.appendChild(tail);
  // the new paragraph never opens with a space, the old one never ends with one
  const firstText = document.createTreeWalker(np, NodeFilter.SHOW_TEXT).nextNode();
  if (firstText) firstText.data = firstText.data.replace(/^\s+/, '');
  const texts = []; const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); while (w.nextNode()) texts.push(w.currentNode);
  if (texts.length) texts[texts.length - 1].data = texts[texts.length - 1].data.replace(/\s+$/, '');
  // the new paragraph inherits the paragraph's style, but not "no indent" (only a first paragraph has that)
  if (p.className) np.className = p.className.replace(/\bps-noindent\b/, '').trim();
  if (!np.className) np.removeAttribute('class');
  p.after(np);
  return serialize(frag);
}

/** Join paragraph #index with the one after it. */
export function mergeParagraphHtml(html, index) {
  const frag = parse(html);
  const list = proseParagraphs(frag);
  const a = list[index], b = list[index + 1];
  if (!a || !b || a.nextElementSibling !== b) return null;
  if (a.textContent && !/\s$/.test(a.textContent)) a.appendChild(document.createTextNode(' '));
  while (b.firstChild) a.appendChild(b.firstChild);
  b.remove();
  return serialize(frag);
}

function applyChange(book, el, next, label) {
  if (next == null || next === el.content) { toast('That paragraph has changed — run the check again.', 'warn'); return false; }
  undoStack.push({ elId: el.id, html: el.content, label });
  el.content = next;
  touch('elements');
  const ed = getEditor();
  if (ed && !ed.isDestroyed && state.currentId === el.id) ed.commands.setContent(el.content);
  return true;
}

export function paragraphsTab(body, book, rerun) {
  clear(body);
  // the open chapter's latest text
  const ed = getEditor();
  const cur = book.elements.find((e) => e.id === state.currentId);
  if (ed && !ed.isDestroyed && cur) cur.content = ed.getHTML();
  const lang = book.meta.language || 'en';
  const genre = book.meta.genre || '';
  const chapters = orderedElements(book).filter((e) => !SKIP.has(e.type) && !ELEMENT_TYPES[e.type]?.generated && (e.include?.print || e.include?.ebook));
  const all = [];
  let paraTotal = 0, longTotal = 0, wordsTotal = 0;
  for (const el of chapters) {
    const paras = proseParagraphs(parse(fillPlaceholders(el.content || '', book))).map((p) => p.textContent);
    const st = paragraphStats(paras, genre);
    paraTotal += st.count; longTotal += st.overLong; wordsTotal += st.average * st.count;
    for (const a of paragraphAdvice(paras, { lang, genre })) {
      const key = `${el.id}:${a.kind}:${paras[a.index]?.slice(0, 40)}:${a.at || 0}`;
      if (!dismissed.has(key)) all.push({ ...a, el, key, text: paras[a.index], next: paras[a.index + 1] });
    }
  }
  const t = paragraphStats([], genre).target;
  add(body,
    h('div.notice', icon('info', 16), h('span', `Booky reads each paragraph’s length, how the wording carries on from sentence to sentence, transition words (“The next morning”, “However”) and dialogue. Targets for ${t.kind}: paragraphs over about ${t.long} words get a split suggestion${genre ? '' : ' (set the genre in Book details for non-fiction targets)'}. Every change can be undone.`)),
    h('div.stat-grid', { style: { margin: '12px 0' } },
      h('div.stat', h('b', paraTotal.toLocaleString()), h('span', 'Paragraphs')),
      h('div.stat', h('b', paraTotal ? Math.round(wordsTotal / paraTotal) : '—'), h('span', 'Average words')),
      h('div.stat', h('b', longTotal), h('span', `Over ${t.long} words`)),
      h('div.stat', h('b', all.length), h('span', 'Suggestions'))));
  if (undoStack.length) {
    const last = undoStack[undoStack.length - 1];
    add(body, h('div.row', { style: { marginBottom: '10px' } }, btn(`Undo: ${last.label}`, { icon: 'undo-2', cls: 'btn-sm', onClick: () => {
      const u = undoStack.pop();
      const el = book.elements.find((e) => e.id === u.elId);
      if (el) { el.content = u.html; touch('elements'); const e2 = getEditor(); if (e2 && !e2.isDestroyed && state.currentId === el.id) e2.commands.setContent(el.content); }
      rerun();
    } })));
  }
  if (!all.length) { add(body, h('div.empty-state', icon('circle-check', 30), h('h3', 'Paragraphs look well balanced'), h('p', 'Nothing too long, no speakers sharing a paragraph, and no runs of fragments to join.'))); return; }
  const LABEL = { split: 'Split', speaker: 'New speaker', merge: 'Join' };
  let lastEl = null;
  for (const a of all) {
    if (a.el !== lastEl) { lastEl = a.el; add(body, h('div.review-group', fillPlaceholders(displayTitle(book, a.el), book), h('span.badge', all.filter((x) => x.el === a.el).length))); }
    const preview = a.kind === 'merge'
      ? h('div.pa-text', h('span', a.text), h('span.pa-join', ' ⟵ joins ⟶ '), h('span', a.next || ''))
      : h('div.pa-text', h('span', `…${a.text.slice(Math.max(0, a.at - 160), a.at).trimEnd()}`), h('span.pa-mark', { title: 'New paragraph here' }, '¶'), h('span', `${a.text.slice(a.at, a.at + 160).trimStart()}…`));
    add(body, h(`div.card.finding.pa-card.pa-${a.kind}`, { style: { marginBottom: '10px', padding: '12px 14px' } },
      h('div.row', { style: { gap: '8px', alignItems: 'baseline' } }, h('span.pa-kind', LABEL[a.kind]), h('b', a.reason), h('span.grow'), h('span.small.muted', `${a.words} words`)),
      preview,
      h('div.row', { style: { gap: '6px', marginTop: '8px' } },
        btn(a.kind === 'merge' ? 'Join these' : 'Split here', { cls: 'btn-sm', kind: 'primary', icon: a.kind === 'merge' ? 'merge' : 'scissors', onClick: () => {
          const next = a.kind === 'merge' ? mergeParagraphHtml(a.el.content, a.index) : splitParagraphHtml(a.el.content, a.index, a.at);
          if (applyChange(book, a.el, next, a.kind === 'merge' ? 'join paragraphs' : 'split paragraph')) { toast(a.kind === 'merge' ? 'Joined' : 'Split — a new paragraph starts there', 'success', 1600); rerun(); }
        } }),
        btn('Show', { cls: 'btn-sm', icon: 'eye', onClick: () => withEditor(a.el.id, (e) => {
          let found = null;
          e.state.doc.descendants((node, pos) => { if (found) return false; if (node.type.name === 'paragraph' && node.textContent === a.text) found = { from: pos + 1, to: pos + node.nodeSize - 1 }; return !found; });
          if (!found) { toast('Couldn’t find that paragraph — it may have changed.', 'warn'); return; }
          e.chain().focus().setTextSelection(found).run();
          e.view.domAtPos(found.from)?.node?.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }) }),
        btn('Keep as is', { cls: 'btn-sm', kind: 'ghost', onClick: () => { dismissed.add(a.key); rerun(); } }))));
  }
}
