import test from 'node:test';
import assert from 'node:assert/strict';
import { paragraphAdvice, splitPoints, speakerTurns, paragraphStats, targets, countWords } from '../src/lang/paragraphs.js';

const LONG = 'The storm had been building since noon, and by evening the harbour was empty of boats. Anna watched the waves from the lamp room, counting the seconds between flashes. Her grandfather had kept this light for forty years, and he had never once let it fail. She checked the oil, trimmed the wick and wiped the salt from the glass. The wind pulled at the tower as if it meant to lift it whole. ' +
  'The next morning the sea was flat and grey, and the village came down to the shore to count the damage. Three boats had broken from their moorings and one lay upturned on the rocks. The fishermen stood in silence while the children ran along the tideline collecting rope and splintered wood. Nobody spoke of the light, but everyone looked up at it.';

test('a long paragraph is split where the scene moves on', () => {
  assert.ok(countWords(LONG) > 130);
  const pts = splitPoints(LONG, { target: 130 });
  assert.equal(pts.length, 1);
  assert.ok(LONG.slice(pts[0].at).startsWith('The next morning'), LONG.slice(pts[0].at, pts[0].at + 30));
  assert.match(pts[0].reason, /time, place/);
});

test('splits never leave a stub and short paragraphs are left alone', () => {
  assert.deepEqual(splitPoints('One. Two. Three.'), []);
  const advice = paragraphAdvice(['Short and fine.', 'Also fine here.'], {});
  assert.equal(advice.filter((a) => a.kind === 'split').length, 0);
});

test('a second speaker gets a new paragraph; the same speaker does not', () => {
  const two = '“Come here,” Tom said. Mary looked up from the stove. “Why should I?”';
  const t = speakerTurns(two);
  assert.equal(t.length, 1);
  assert.ok(two.slice(t[0].at).startsWith('“Why'));
  assert.deepEqual(speakerTurns('“Come here,” Tom said. He waved his hand. “Now.”'), []);
  assert.deepEqual(speakerTurns('“Come here,” Tom said. “Now, please.”'), []);
});

test('runs of short paragraphs that carry one thought are offered as a merge', () => {
  const paras = ['The door creaked.', 'It swung open slowly.', 'Nothing moved inside.', 'Later that week, the council met to discuss the harbour budget and the new pier.'];
  const m = paragraphAdvice(paras, {}).filter((a) => a.kind === 'merge');
  assert.equal(m.length, 1);
  assert.equal(m[0].index, 0);
  // dialogue lines stay as they are
  assert.equal(paragraphAdvice(['“Yes.”', '“No.”', '“Maybe.”'], {}).length, 0);
});

test('non-fiction allows longer paragraphs; stats', () => {
  assert.ok(targets('Business').long > targets('Thriller').long);
  const s = paragraphStats([LONG, 'One line.'], '');
  assert.equal(s.count, 2);
  assert.equal(s.overLong, 1);
  assert.equal(s.short, 1);
});

test('other languages: length and continuity still work', () => {
  const ta = Array.from({ length: 26 }, (_, i) => `கடல் அலைகள் கரையை மோதின ${i} முறை, மீனவர்கள் படகுகளை இழுத்தனர் மற்றும் குழந்தைகள் ஓடினர்.`).join(' ');
  const adv = paragraphAdvice([ta], { lang: 'ta' });
  assert.ok(adv.some((a) => a.kind === 'split'));
});
