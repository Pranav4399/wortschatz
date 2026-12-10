#!/usr/bin/env python3
"""Turns data/cards.tsv into data/deck.js. Run after editing the TSV:  python3 tools/build.py

Columns: pos, german, english, hint, level, priority, groups, use, forms, example_de, example_en, sources
forms is "present|past|perfect" for verbs, the plural for nouns, "comparative|opposite" for adjectives.

A card's progress is stored under "pos:german", so changing the German text of a card restarts it.
"""
import collections
import hashlib
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
LEVELS = ['A1', 'A2', 'B1', 'B2']
GROUPS = {
    'verb': 'regular irregular separable inseparable reflexive preposition dative modal',
    'noun': 'people home food body school work travel nature time society abstract other',
    'adj': 'feelings character description color preposition other',
    'adv': 'time frequency place manner connector',
    'word': 'preposition conjunction pronoun question particle',
    'phrase': 'everyday opinion expression',
    'number': 'numbers clock calendar',
}
COLUMNS = 'pos german english hint level priority groups use forms exde exen sources'.split()


def read_cards(path):
    cards, problems = {}, []
    for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        if not line.strip() or line.startswith('#'):
            continue
        cells = [c.strip() for c in line.split('\t')]
        if len(cells) != len(COLUMNS):
            problems.append(f'line {number}: {len(cells)} columns')
            continue
        r = dict(zip(COLUMNS, cells))
        pos = r['pos']
        if pos not in GROUPS or r['level'] not in LEVELS or r['priority'] not in ('1', '2', '3') or not r['german'] or not r['english']:
            problems.append(f'line {number}: bad pos, level, priority or empty word: {r["german"]}')
            continue
        card = {'id': f'{pos}:{r["german"]}', 'p': pos, 'de': r['german'], 'en': r['english'], 'lv': r['level'],
                'g': [g for g in (x.strip() for x in r['groups'].split(',')) if g in GROUPS[pos].split()]}
        if not card['g']:
            card['g'] = ['other'] if 'other' in GROUPS[pos].split() else []
        for key, column in (('hint', 'hint'), ('use', 'use'), ('ex', 'exde'), ('exen', 'exen')):
            if r[column]:
                card[key] = r[column]
        forms = r['forms'].split('|')
        if pos == 'verb':
            if len(forms) == 3 and all(forms):
                card['pr'], card['pt'], card['pf'] = forms
            else:
                problems.append(f'line {number}: verb without three forms: {r["german"]}')
        elif pos == 'noun':
            m = re.match(r'(der|die|das) (.+)', r['german'])
            if m:  # a few nouns, such as Ostern, are used without one
                card['art'], card['de'] = m.groups()
            if r['forms']:
                card['pl'] = r['forms']
        elif pos == 'adj':
            for key, value in zip(('cmp', 'opp'), forms):
                if value:
                    card[key] = value
        if card['id'] in cards:
            continue
        card['_order'] = (int(r['priority']) + LEVELS.index(r['level']), int(r['priority']),
                          -min(int(r['sources'] or 0), 4),
                          # Stable shuffle, so look-alike words are not introduced next to each other.
                          hashlib.md5(card['id'].encode()).hexdigest())
        cards[card['id']] = card
    return list(cards.values()), problems


def drop_twins(cards):
    """The sources often file one word twice, e.g. "die Woche" as a noun and as a time expression."""
    keep_order = ['noun', 'verb', 'adj', 'adv', 'word', 'phrase', 'number']
    seen = collections.defaultdict(list)
    kept = []
    for c in sorted(cards, key=lambda c: keep_order.index(c['p'])):
        word = re.sub(r'^(der|die|das) ', '', c['de'])  # case matters: arm / Arm
        gloss = re.split(r'[;,]', c['en'].lower())[0].strip()
        twin = any((c['p'] == 'phrase' and p == 'verb') or (c['p'] == 'number' and p == 'noun') or gloss == g
                   for p, g in seen[word] if p != c['p'])
        if not twin:
            seen[word].append((c['p'], gloss))
            kept.append(c)
    return kept


def add_alternatives(cards):
    """Words sharing an English prompt list each other, so a correct synonym can be recognised."""
    same = collections.defaultdict(list)
    for c in cards:
        same[(c['p'], c['en'].lower())].append(c)
    for group in same.values():
        for c in group:
            others = [f'{o["art"]} {o["de"]}' if 'art' in o else o['de'] for o in group if o is not c]
            if others:
                c['alt'] = ', '.join(others[:4])


def main():
    cards, problems = read_cards(ROOT / 'data' / 'cards.tsv')
    cards = drop_twins(cards)
    add_alternatives(cards)
    cards.sort(key=lambda c: c.pop('_order'))
    body = ',\n'.join(json.dumps(c, ensure_ascii=False, separators=(',', ':')) for c in cards)
    (ROOT / 'data' / 'deck.js').write_text(f'window.DECK=[\n{body}\n];\n', encoding='utf-8')
    for p in problems[:50]:
        print(p, file=sys.stderr)
    print(f'{len(cards)} cards, {len(problems)} problems')
    print(dict(collections.Counter(c['p'] for c in cards)))
    print(dict(collections.Counter(c['lv'] for c in cards)))


if __name__ == '__main__':
    main()
