// Paragraph advisor (pure, unit-tested): where a long paragraph could be split, where a second speaker
// should start a new paragraph, and where a run of very short paragraphs could be joined — judged by length,
// continuity (how much the wording carries on from one sentence to the next) and context (transition words,
// dialogue). Works in any language: sentences come from the language's own rules, words from Unicode;
// the transition and pronoun lists are English and simply don't fire in other languages.
import { splitSentences } from '../core/writing.js';

const NONFICTION = /non-?fiction|business|self-?help|academic|history|science|textbook|biography|memoir|guide|how-?to|reference|travel|cook/i;

/** Length targets in words, by kind of book. */
export function targets(genre = '') {
  return NONFICTION.test(genre) ? { long: 170, veryLong: 260, short: 12, kind: 'non-fiction' } : { long: 130, veryLong: 210, short: 10, kind: 'fiction' };
}

// sentences that usually open a new beat: a shift of time, place, viewpoint or argument
const SHIFT = /^["“‘']?(meanwhile|later|afterwards?|the next (morning|day|night|week|year)|that (night|evening|morning|afternoon)|hours? later|days? later|weeks? later|years? later|by (the time|morning|evening|nightfall)|elsewhere|back (at|in|home)|when (she|he|they|we|i) (woke|arrived|returned|got)|however|on the other hand|in contrast|nevertheless|still,|but then|then,|suddenly|in the end|eventually|first(ly)?,|second(ly)?,|finally,|another|for example|for instance|in short|to sum up|consider)\b/i;
// sentences that lean on the one before ("He…", "This…") and want to stay with it
const LEANS = /^["“‘']?(he|she|they|it|this|that|these|those|his|her|their|its|there|then|so|and|but|yet|or|also|too|which|who)\b/i;

const wordsOf = (s) => (String(s).toLowerCase().match(/[\p{L}\p{M}\p{N}'’]+/gu) || []).filter((w) => w.length > 2 || /[^\p{Script=Latin}]/u.test(w));
const countWords = (s) => (String(s).match(/[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu) || []).length;

/** Is this sentence dialogue, and does it start a new speaker's turn? */
const isQuote = (s) => /^\s*["“«„‘]/.test(s);

/**
 * Overlap of content words between two stretches of text (0 … 1). Words that appear in most of the
 * chapter ("the", a character's name everywhere) carry no signal and are left out.
 */
function cohesion(a, b, common) {
  const A = new Set(wordsOf(a).filter((w) => !common.has(w))), B = new Set(wordsOf(b).filter((w) => !common.has(w)));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / Math.sqrt(A.size * B.size);
}

/** Words found in a large share of the paragraphs: too common to say anything about continuity. */
function commonWords(paras) {
  const df = new Map();
  for (const p of paras) for (const w of new Set(wordsOf(p))) df.set(w, (df.get(w) || 0) + 1);
  const limit = Math.max(3, paras.length * 0.25);
  return new Set([...df].filter(([w, n]) => n >= limit || w.length <= 3).map(([w]) => w));
}

/**
 * Best places to split one paragraph. Returns [{ at, score, reason }] — at is the character offset where the
 * new paragraph starts. Splits leave at least two sentences (or ~35 words) on each side.
 */
export function splitPoints(text, { lang = 'en', common = new Set(), maxSplits = 2, target = 130 } = {}) {
  const sents = splitSentences(text, lang);
  if (sents.length < 4) return [];
  const words = sents.map((s) => countWords(s.text));
  const total = words.reduce((a, b) => a + b, 0);
  const cands = [];
  let before = 0;
  for (let i = 1; i < sents.length; i++) {
    before += words[i - 1];
    const after = total - before;
    if (i < 2 || sents.length - i < 2 || before < 30 || after < 30) continue;
    const prev = sents.slice(Math.max(0, i - 2), i).map((s) => s.text).join(' ');
    const next = sents.slice(i, i + 2).map((s) => s.text).join(' ');
    const join = cohesion(prev, next, common);
    const s = sents[i].text;
    let score = 1 - join, reason = 'the wording moves on here';
    if (SHIFT.test(s)) { score += 0.6; reason = 'a change of time, place or argument starts here'; }
    if (isQuote(s) && !isQuote(sents[i - 1].text)) { score += 0.5; reason = 'dialogue starts here'; }
    if (LEANS.test(s)) score -= 0.45; // "He…", "This…" lean on the sentence before
    // balance: prefer splits near the middle, or that bring each part close to the target
    score -= Math.abs(before - total / 2) / total * 0.5;
    cands.push({ at: sents[i].start, score, reason, before, sentence: i });
  }
  cands.sort((a, b) => b.score - a.score);
  const picked = [];
  const parts = total > target * 2.4 ? Math.min(maxSplits, Math.round(total / target) - 1) : 1;
  for (const c of cands) {
    if (picked.length >= parts) break;
    // keep at least two sentences between splits
    if (picked.some((p) => Math.abs(p.sentence - c.sentence) < 2)) continue;
    // a moderately long paragraph is only split at a real change; a very long one at its best place anyway
    if (c.score < 0.35 && total <= target * 1.6) continue;
    picked.push(c);
  }
  return picked.sort((a, b) => a.at - b.at).map(({ at, score, reason }) => ({ at, score: Math.round(score * 100) / 100, reason }));
}

const SAYS = '(?:said|says|asked|asks|replied|whispered|shouted|added|answered|muttered|called|cried|told)';
const PRONOUN = /^(he|she|they|it|i|we|you|his|her|their|its|this|that|there|then|the|a|an)$/i;
/** Who speaks or acts in a sentence: "Tom said", "said Tom", or a named subject ("Mary looked up"). */
function actor(s) {
  const tail = s.replace(/^\s*["“«„‘][^"”»‘’]*["”»’]?/, ' ');
  const m = tail.match(new RegExp(`\\b([A-Z][\\p{L}'’-]+)\\s+${SAYS}\\b|\\b${SAYS}\\s+([A-Z][\\p{L}'’-]+)`, 'u'));
  if (m) return m[1] || m[2];
  const first = tail.trim().match(/^([A-Z][\p{L}'’-]+)/u)?.[1];
  return first && !PRONOUN.test(first) ? first : null;
}

/** A second speaker inside one paragraph: [{ at }] where the other person's line begins. */
export function speakerTurns(text, lang = 'en') {
  const sents = splitSentences(text, lang);
  const out = [];
  let speaker = null, pending = null;
  for (const s of sents) {
    const who = actor(s.text);
    if (isQuote(s.text)) {
      // a quoted line after someone else was named: the new person speaks
      if (speaker && pending && pending !== speaker) out.push({ at: s.start });
      speaker = who || pending || speaker;
      pending = null;
    } else if (who) {
      if (!speaker) speaker = who; else pending = who;
    }
  }
  return out;
}

/**
 * Advice for one chapter's paragraphs (plain text, in order).
 * @returns [{ kind: 'split'|'speaker'|'merge', index, words, at?, reason, detail }]
 */
export function paragraphAdvice(paras, { lang = 'en', genre = '' } = {}) {
  const t = targets(genre);
  const common = commonWords(paras);
  const out = [];
  paras.forEach((p, i) => {
    const w = countWords(p);
    if (!w) return;
    const turns = speakerTurns(p, lang);
    if (turns.length) out.push({ kind: 'speaker', index: i, words: w, at: turns[0].at, reason: 'A second speaker starts here — new speakers usually get a new paragraph.' });
    if (w > t.long) {
      const pts = splitPoints(p, { lang, common, target: t.long, maxSplits: w > t.veryLong ? 3 : 1 });
      for (const pt of pts) {
        if (turns.some((x) => Math.abs(x.at - pt.at) < 3)) continue;
        out.push({ kind: 'split', index: i, words: w, at: pt.at, score: pt.score, reason: `${w} words — ${pt.reason}.`, severity: w > t.veryLong ? 'high' : 'medium' });
      }
    }
  });
  // runs of very short, non-dialogue paragraphs that carry on the same thought
  for (let i = 0; i < paras.length - 1; i++) {
    const a = paras[i], b = paras[i + 1];
    const wa = countWords(a), wb = countWords(b);
    if (!wa || !wb || wa > t.short || wb > t.short * 2 || isQuote(a) || isQuote(b)) continue;
    const runShort = [i - 1, i + 2].filter((k) => paras[k] && countWords(paras[k]) <= t.short && !isQuote(paras[k])).length;
    const leans = LEANS.test(b.trim()) && !SHIFT.test(b.trim());
    const join = cohesion(a, b, common);
    if ((leans || join > 0.25) && runShort >= 1) {
      out.push({ kind: 'merge', index: i, words: wa + wb, reason: leans ? 'The next paragraph carries on this thought.' : 'These short paragraphs share the same subject.' });
      i++; // don't chain merges
    }
  }
  return out.sort((a, b) => a.index - b.index || (a.at || 0) - (b.at || 0));
}

/** Paragraph-length profile of a chapter: { count, average, longest, overLong, short } */
export function paragraphStats(paras, genre = '') {
  const t = targets(genre);
  const w = paras.map(countWords).filter(Boolean);
  if (!w.length) return { count: 0, average: 0, longest: 0, overLong: 0, short: 0, target: t };
  return { count: w.length, average: Math.round(w.reduce((a, b) => a + b, 0) / w.length), longest: Math.max(...w), overLong: w.filter((x) => x > t.long).length, short: w.filter((x) => x <= t.short).length, target: t };
}

export { countWords };
