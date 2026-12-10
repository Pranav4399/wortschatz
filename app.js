'use strict';

const CATEGORIES = [
  ['verb', 'Verbs', [['regular', 'Regular'], ['irregular', 'Irregular'], ['separable', 'Separable'], ['inseparable', 'Inseparable'], ['reflexive', 'Reflexive'], ['preposition', 'With preposition'], ['dative', 'Dative'], ['modal', 'Modal & auxiliary']]],
  ['noun', 'Nouns', [['people', 'People & family'], ['home', 'Home & objects'], ['food', 'Food & drink'], ['body', 'Body & health'], ['school', 'School & study'], ['work', 'Work & money'], ['travel', 'Travel & city'], ['nature', 'Nature & environment'], ['time', 'Time'], ['society', 'Society & media'], ['abstract', 'Ideas & abstract'], ['other', 'Other']]],
  ['adj', 'Adjectives', [['feelings', 'Feelings'], ['character', 'People & character'], ['description', 'Describing things'], ['color', 'Colours'], ['preposition', 'With preposition'], ['other', 'Other']]],
  ['adv', 'Adverbs', [['time', 'Time'], ['frequency', 'Frequency'], ['place', 'Place & direction'], ['manner', 'Manner & degree'], ['connector', 'Connecting']]],
  ['word', 'Little words', [['preposition', 'Prepositions'], ['conjunction', 'Conjunctions'], ['pronoun', 'Pronouns & articles'], ['question', 'Question words'], ['particle', 'Particles']]],
  ['phrase', 'Phrases', [['everyday', 'Everyday talk'], ['opinion', 'Opinions & discussion'], ['expression', 'Fixed expressions']]],
  ['number', 'Numbers & time', [['numbers', 'Numbers'], ['clock', 'Clock & date'], ['calendar', 'Days, months, seasons']]],
];
const LEVELS = ['A1', 'A2', 'B1', 'B2'];
const DIRS = { ed: 'English → German', de: 'German → English', sn: 'Sentences' };
const GENDER = { der: 'Picture it frozen in blue ice', die: 'Picture it covered in pink blossoms', das: 'Picture it buried in sand' };
const ENDINGS = [['ung', 'die'], ['heit', 'die'], ['keit', 'die'], ['schaft', 'die'], ['ion', 'die'], ['tät', 'die'], ['chen', 'das'], ['lein', 'das']];
const KEY = 'wortschatz.v1';
const LEARN_AHEAD = 20 * 60 * 1000;
const MATURE_DAYS = 21;

const { fsrs, createEmptyCard, Rating, State } = window.FSRS;
const scheduler = fsrs({ request_retention: 0.9, maximum_interval: 365, enable_fuzz: true, learning_steps: ['1m', '10m'], relearning_steps: ['10m'] });
const LEECH_LAPSES = 8;

const DECK = window.DECK || [];
const BY_ID = new Map(DECK.map(c => [c.id, c]));
const app = document.getElementById('app');

let store = load();
let view = { name: 'home' };
let openCat = null;
let undoStack = [];

/* ---------- storage ---------- */

function blank() {
  return { v: 2, dir: 'ed', cards: {}, days: {}, settings: { newPerDay: 60, goal: 200, sentencesPerDay: 20 } };
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.cards) {
      const settings = { ...blank().settings, ...s.settings };
      /* Version 1 saved its smaller defaults with the progress. Raise them unless they were changed. */
      if (!s.v && settings.newPerDay === 20) settings.newPerDay = 60;
      if (!s.v && settings.goal === 80) settings.goal = 200;
      return { ...blank(), ...s, v: 2, settings };
    }
  } catch (e) { console.error(e); }
  return blank();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(store)); }
  catch (e) { alert('Could not save progress: ' + e.message); }
}

/* A study day starts at 4 am, as in Anki. */
function dayKey(date = new Date()) {
  const d = new Date(date.getTime() - 4 * 3600e3);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}
function dayEnd(now) {
  const d = new Date(now.getTime() - 4 * 3600e3);
  d.setHours(24, 0, 0, 0);
  return d.getTime() + 4 * 3600e3;
}
function today() {
  return store.days[dayKey()] || (store.days[dayKey()] = { reviews: 0, right: 0, fresh: 0, extra: 0 });
}
function streak() {
  const need = Math.min(20, store.settings.goal);
  const done = k => store.days[k] && store.days[k].reviews >= need;
  const d = new Date();
  let n = 0;
  if (!done(dayKey(d))) d.setDate(d.getDate() - 1);
  while (done(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

/* ---------- queue ---------- */

const inScope = (card, pos, group) => (!pos || card.p === pos) && (!group || card.g.includes(group));
const stateOf = (dir, id) => store.cards[dir + '|' + id];
/* Sentences have their own daily allowance, so they do not use up the new words. */
const quota = () => store.dir === 'sn'
  ? { limit: store.settings.sentencesPerDay, used: 'freshS', extra: 'extraS' }
  : { limit: store.settings.newPerDay, used: 'fresh', extra: 'extra' };
const newLeft = () => {
  const q = quota();
  return Math.max(0, q.limit + (today()[q.extra] || 0) - (today()[q.used] || 0));
};

/* A word's sentence unlocks once the word has been learned in either direction. */
const learnedWord = id => ['ed', 'de'].some(d => {
  const s = stateOf(d, id);
  return s && (s.state === State.Review || s.state === State.Relearning);
});
const available = c => store.dir !== 'sn' || Boolean(c.ex && c.exen && (stateOf('sn', c.id) || learnedWord(c.id)));

function buckets(pos, group) {
  const now = new Date();
  const t = now.getTime();
  const end = dayEnd(now);
  const dir = store.dir;
  const other = dir === 'ed' ? 'de' : 'ed';
  const key = dayKey(now);
  const out = { learning: [], later: [], review: [], fresh: [] };
  for (const c of DECK) {
    if (!inScope(c, pos, group)) continue;
    const s = stateOf(dir, c.id);
    if (!s && dir === 'sn') {
      if (available(c)) out.fresh.push(c);
    } else if (!s) {
      /* Do not introduce the same word in both directions on one day. */
      const sib = stateOf(other, c.id);
      if (!sib || sib.first !== key) out.fresh.push(c);
    } else if (s.state === State.Review) {
      if (s.due < end) out.review.push([s.due, c]);
    } else if (s.due <= t) {
      out.learning.push([s.due, c]);
    } else if (s.due < end) {
      out.later.push([s.due, c]);
    }
  }
  for (const k of ['learning', 'later', 'review']) out[k] = out[k].sort((a, b) => a[0] - b[0]).map(x => x[1]);
  return out;
}

function nextCard(pos, group, lastId) {
  const b = buckets(pos, group);
  if (b.learning.length) return b.learning[0];
  const fresh = b.fresh.slice(0, newLeft());
  if (b.review.length && fresh.length) {
    /* Spread new words evenly between the reviews. */
    const every = Math.max(1, Math.round(b.review.length / fresh.length));
    return today().reviews % (every + 1) === every ? fresh[0] : b.review[0];
  }
  if (b.review.length) return b.review[0];
  if (fresh.length) return fresh[0];
  const soon = b.later.filter(c => stateOf(store.dir, c.id).due - Date.now() <= LEARN_AHEAD);
  return soon.find(c => c.id !== lastId) || soon[0] || null;
}

/* ---------- answering ---------- */

function answer(id, right) {
  const key = store.dir + '|' + id;
  const now = new Date();
  const prev = store.cards[key];
  const day = today();
  undoStack.push({ key, id, dir: store.dir, prev: prev && { ...prev }, day: dayKey(now), stats: { ...day } });
  if (undoStack.length > 50) undoStack.shift();

  const card = prev
    ? { due: new Date(prev.due), stability: prev.stability, difficulty: prev.difficulty, scheduled_days: prev.scheduled_days, reps: prev.reps, lapses: prev.lapses, learning_steps: prev.learning_steps, state: prev.state, last_review: new Date(prev.last) }
    : createEmptyCard(now);
  const next = scheduler.next(card, now, right ? Rating.Good : Rating.Again).card;
  store.cards[key] = {
    due: next.due.getTime(), stability: next.stability, difficulty: next.difficulty, scheduled_days: next.scheduled_days,
    reps: next.reps, lapses: next.lapses, learning_steps: next.learning_steps, state: next.state,
    last: now.getTime(), first: prev ? prev.first : dayKey(now),
  };
  day.reviews++;
  if (right) day.right++;
  if (!prev) day[quota().used] = (day[quota().used] || 0) + 1;
  save();
}

function undo() {
  const u = undoStack.pop();
  if (!u) return;
  if (u.prev) store.cards[u.key] = u.prev; else delete store.cards[u.key];
  store.days[u.day] = u.stats;
  store.dir = u.dir;
  save();
  view = { ...view, id: u.id, shown: true };
  render();
}

/* ---------- speech ---------- */

function speak(text) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text.replace(/\(.*?\)/g, '').replace(/[|·]/g, ''));
  u.lang = 'de-DE';
  u.rate = 0.85;
  const voice = speechSynthesis.getVoices().find(v => v.lang.startsWith('de'));
  if (voice) u.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

/* ---------- rendering ---------- */

function el(tag, props, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) n.append(c);
  return n;
}
const bar = fraction => el('div', { class: 'bar' }, el('i', { style: `width:${Math.min(100, fraction * 100)}%` }));

function render() {
  app.replaceChildren(...(view.name === 'home' ? home() : review()));
}

function home() {
  const day = today();
  const goal = store.settings.goal;
  let learned = 0;
  let mature = 0;
  const level = Object.fromEntries(LEVELS.map(l => [l, [0, 0]]));
  for (const c of DECK) {
    const s = stateOf(store.dir, c.id);
    if (store.dir === 'sn' && !c.ex) continue;
    level[c.lv][1]++;
    if (!s || s.state !== State.Review) continue;
    learned++;
    level[c.lv][0]++;
    if (s.scheduled_days >= MATURE_DAYS) mature++;
  }

  const counts = (pos, group) => {
    const b = buckets(pos, group);
    const due = b.review.length + b.learning.length + b.later.length;
    const total = DECK.filter(c => inScope(c, pos, group) && available(c)).length;
    return { total, text: due ? `${due} due · ${total}` : `${total}` };
  };
  const start = (pos, group, title) => () => { view = { name: 'review', pos, group, title }; advance(); };

  const row = (pos, label, groups) => {
    const c = counts(pos);
    if (!c.total) return null;
    const subs = groups.map(([g, name]) => [g, name, counts(pos, g)]).filter(x => x[2].total);
    return el('div', { class: 'cat' },
      el('div', { class: 'head' },
        el('button', { class: 'open', onclick: start(pos, null, label) }, el('b', null, label), el('span', { class: 'count' }, c.text)),
        subs.length > 1 && el('button', { class: 'more', 'aria-label': 'Show groups in ' + label, 'aria-expanded': String(openCat === pos), onclick: () => { openCat = openCat === pos ? null : pos; render(); } }, openCat === pos ? '−' : '+')),
      openCat === pos && el('div', { class: 'subs' }, subs.map(([g, name, n]) =>
        el('button', { onclick: start(pos, g, `${label}: ${name}`) }, el('span', null, name), el('span', { class: 'count' }, n.text)))));
  };

  const all = counts();
  return [
    el('div', { class: 'row' }, el('h1', null, 'Wortschatz'), el('span', { class: 'soft' }, `${streak()} day streak`)),
    el('div', { class: 'toggle' }, Object.entries(DIRS).map(([d, name]) =>
      el('button', { class: store.dir === d ? 'on' : '', 'aria-pressed': String(store.dir === d), onclick: () => { store.dir = d; save(); render(); } }, name))),
    el('div', { class: 'soft' }, `Today: ${day.reviews} / ${goal} answers${day.reviews >= goal ? ' · goal reached' : ''} · ${newLeft()} new ${store.dir === 'sn' ? 'sentences' : 'cards'} left`),
    bar(day.reviews / goal),
    el('div', { class: 'levels soft' }, LEVELS.map(l => el('div', null, `${l} ${level[l][0]}/${level[l][1]}`, bar(level[l][1] ? level[l][0] / level[l][1] : 0)))),
    el('p', { class: 'soft' }, `${learned} cards learned · ${mature} mastered (not due for 3+ weeks)`),
    store.dir === 'sn' && el('p', { class: 'soft note' }, all.total
      ? 'Say the whole sentence in German. Right means the meaning, article, verb position and verb form are correct. Other wording is fine.'
      : 'No sentences yet. A sentence unlocks once you have learned its word, so study some words first.'),
    el('div', { class: 'cat' }, el('div', { class: 'head' },
      el('button', { class: 'open', onclick: start(null, null, 'Everything') }, el('b', null, 'Everything (mixed)'), el('span', { class: 'count' }, all.text)))),
    ...CATEGORIES.map(c => row(...c)),
    settings(),
  ].filter(Boolean);
}

function settings() {
  const num = (label, key, min) => el('label', null, label, el('input', {
    type: 'number', min, value: store.settings[key],
    onchange: e => { store.settings[key] = Math.max(min, Math.round(+e.target.value) || min); save(); render(); view.settingsOpen = true; },
  }));
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: importProgress });
  return el('details', { open: view.settingsOpen, ontoggle: e => { view.settingsOpen = e.target.open; } },
    el('summary', null, 'Settings and backup'),
    num('New cards per day', 'newPerDay', 0),
    num('New sentences per day', 'sentencesPerDay', 0),
    num('Daily goal (answers)', 'goal', 1),
    el('p', { class: 'soft' }, 'Progress lives only in this browser. Export a backup now and then, or to move to another device.'),
    el('div', { class: 'row', style: 'justify-content:flex-start;margin-top:10px' },
      el('button', { onclick: exportProgress }, 'Export'),
      el('button', { onclick: () => file.click() }, 'Import'),
      file,
      el('button', { class: 'link', onclick: reset }, 'Reset all')));
}

function exportProgress() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(store)], { type: 'application/json' }));
  const a = el('a', { href: url, download: `wortschatz-${dayKey()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function importProgress(e) {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const s = JSON.parse(await f.text());
    if (!s || typeof s.cards !== 'object' || typeof s.days !== 'object') throw new Error('not a backup of this app');
    if (!confirm('Replace the progress in this browser with this backup?')) return;
    localStorage.setItem(KEY, JSON.stringify(s));
    store = load();
    undoStack = [];
    render();
  } catch (err) {
    alert('Import failed: ' + err.message);
  }
}
function reset() {
  if (!confirm('Delete all progress in this browser?')) return;
  store = blank();
  undoStack = [];
  save();
  render();
}

/* ---------- review screen ---------- */

function advance() {
  const next = nextCard(view.pos, view.group, view.id);
  view = { ...view, id: next && next.id, shown: false };
  window.scrollTo(0, 0);
  render();
}

const german = c => (c.art ? `${c.art} ${c.de}` : c.de);

/* Plurals stay uncoloured, so that "die Tische" does not look feminine. */
const pluralOnly = c => c.pl === 'no singular' || c.pl === `die ${c.de}` && c.art === 'die';
function gender(c) {
  if (c.p !== 'noun' && c.p !== 'number') return null;
  const m = /^(der|die|das) \S+$/.exec(german(c));
  return m && !pluralOnly(c) ? m[1] : null;
}
function word(c) {
  const g = gender(c);
  return g ? el('span', { class: 'g-' + g }, german(c)) : german(c);
}
function genderHint(c) {
  const g = gender(c);
  if (!g) return null;
  const rule = ENDINGS.find(([end, art]) => art === g && c.de.length > end.length + 2 && c.de.endsWith(end));
  return el('div', { class: 'soft' }, GENDER[g] + (rule ? ` · words ending in -${rule[0]} are usually ${g}` : ''));
}

/* Bolds the words of a sentence that belong to the card. Inflected forms it cannot match stay plain. */
function marked(c) {
  const skip = ['der', 'die', 'das', 'sich', 'hat', 'ist', 'es', 'no', 'plural', 'singular'];
  const forms = new Set([c.de, c.pr, c.pt, c.pf, c.pl].filter(Boolean).join(' ').toLowerCase().split(/[^a-zäöüß]+/).filter(w => w && !skip.includes(w)));
  const hit = w => forms.has(w) || (c.p === 'adj' && w.startsWith(c.de.toLowerCase()) && w.length <= c.de.length + 2);
  return c.ex.split(/([A-Za-zÄÖÜäöüß]+)/).map((part, i) => (i % 2 && hit(part.toLowerCase()) ? el('b', null, part) : part));
}

function details(c) {
  const rows = [];
  if (c.p === 'verb') rows.push(['Present (er/sie)', c.pr], ['Past (Präteritum)', c.pt], ['Perfect', c.pf]);
  if (c.p === 'noun') rows.push(['Plural', c.pl]);
  if (c.p === 'adj') rows.push(['Comparative', c.cmp], ['Opposite', c.opp]);
  rows.push(['Use with', c.use], ['Also possible', store.dir === 'ed' && c.alt]);
  const used = rows.filter(r => r[1]);
  return used.length ? el('dl', { class: 'forms' }, used.map(([k, v]) => [el('dt', null, k), el('dd', null, v)])) : null;
}

const ASK = { verb: 'Say the verb, its present and its past', noun: 'Say it with der / die / das and the plural', adj: 'Say the adjective', adv: 'Say the adverb', word: 'Say the word', phrase: 'Say the whole phrase', number: 'Say it in German' };

function review() {
  const top = el('div', { class: 'row' },
    el('button', { class: 'link', onclick: () => { view = { name: 'home' }; render(); } }, '← Back'),
    el('span', { class: 'soft' }, view.title),
    el('button', { class: 'link', disabled: !undoStack.length, onclick: undo }, 'Undo'));

  const c = view.id && BY_ID.get(view.id);
  if (!c) return [top, finished()];

  const b = buckets(view.pos, view.group);
  const left = el('div', { class: 'soft', style: 'text-align:center' },
    `new ${Math.min(newLeft(), b.fresh.length)} · again ${b.learning.length + b.later.length} · review ${b.review.length}`);

  const sentence = store.dir === 'sn';
  const toGerman = store.dir === 'ed';
  const say = () => speak(sentence ? c.ex : c.p === 'verb' ? [c.de, c.pr, c.pt, c.pf].filter(Boolean).join(', ') : german(c) + (c.pl && c.pl.startsWith('die ') ? ', ' + c.pl : ''));
  const listen = () => window.speechSynthesis && el('button', { class: 'link', onclick: say }, 'Listen');

  const front = sentence
    ? [el('div', { class: 'prompt sentence', lang: 'en' }, c.exen), el('div', { class: 'soft', style: 'margin-top:12px' }, 'Say the sentence in German')]
    : toGerman
    ? [el('div', { class: 'prompt', lang: 'en' }, c.en), c.hint && el('div', { class: 'hint' }, c.hint), el('div', { class: 'soft', style: 'margin-top:12px' }, ASK[c.p])]
    : [el('div', { class: 'prompt', lang: 'de' }, word(c)), el('div', null, listen())];

  const hard = (stateOf(store.dir, c.id) || {}).lapses >= LEECH_LAPSES && el('div', { class: 'hint' }, 'Hard one. Say it aloud three times.');

  const back = view.shown && (sentence
    ? el('div', { class: 'answer', 'aria-live': 'polite' },
      el('div', { class: 'main', lang: 'de' }, marked(c)),
      el('div', null, listen()),
      el('div', { class: 'ex' }, el('div', { lang: 'de' }, word(c), c.pr ? ` · ${c.pr} · ${c.pt} · ${c.pf}` : ''), el('div', { lang: 'en' }, c.en), genderHint(c), c.use && el('div', { class: 'soft' }, 'Use with: ' + c.use)),
      hard)
    : el('div', { class: 'answer', 'aria-live': 'polite' },
    toGerman
      ? [el('div', { class: 'main', lang: 'de' }, word(c)), el('div', null, listen())]
      : [el('div', { class: 'main', lang: 'en' }, c.en), c.hint && el('div', { class: 'hint' }, c.hint)],
    genderHint(c),
    details(c),
    (stateOf(store.dir, c.id) || {}).lapses >= LEECH_LAPSES && el('div', { class: 'hint' }, 'Hard word. Make your own sentence with it and say it aloud.'),
    c.ex && el('div', { class: 'ex' }, el('div', { lang: 'de' }, c.ex), el('div', { lang: 'en' }, c.exen))));

  const actions = el('div', { class: 'actions' }, view.shown
    ? [el('button', { onclick: () => grade(false) }, 'Wrong'), el('button', { class: 'on', onclick: () => grade(true) }, 'Right')]
    : el('button', { class: 'on', onclick: show }, 'Show answer'));

  return [top, left, el('div', { class: 'card' }, front, back), actions];
}

function finished() {
  const b = buckets(view.pos, view.group);
  const waiting = b.later.length;
  return el('div', { class: 'card' },
    el('div', { class: 'prompt' }, waiting ? 'Short break' : 'Done for now'),
    el('p', { class: 'hint' }, waiting ? `${waiting} cards come back in a little while.` : 'Nothing else is due here.'),
    b.fresh.length > 0 && el('p', { style: 'margin-top:20px' }, el('button', { onclick: () => { const q = quota(), d = today(); d[q.extra] = Math.max(d[q.extra] || 0, (d[q.used] || 0) - q.limit) + 10; save(); advance(); } }, `Learn 10 more new ${store.dir === 'sn' ? 'sentences' : 'cards'}`)));
}

function show() {
  view.shown = true;
  render();
}
function grade(right) {
  answer(view.id, right);
  advance();
}

document.addEventListener('keydown', e => {
  if (view.name !== 'review' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  if (e.key === 'Escape') { view = { name: 'home' }; render(); }
  else if (e.key === 'u') undo();
  else if (!view.id) return;
  else if (!view.shown && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); show(); }
  else if (view.shown && (['1', 'w', 'W', 'ArrowLeft'].includes(e.key))) { e.preventDefault(); grade(false); }
  else if (view.shown && (['2', 'c', 'C', 'ArrowRight'].includes(e.key))) { e.preventDefault(); grade(true); }
});

/* Refresh counts when returning to the tab, for example the next morning. */
document.addEventListener('visibilitychange', () => { if (!document.hidden && view.name === 'home') render(); });

if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
render();
