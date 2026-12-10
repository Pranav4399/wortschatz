# Wortschatz

A very small German vocabulary trainer. No server and no build step. Progress is kept in the browser.

## Run it
Open `index.html` in a browser.

## Study
1. Pick a direction, then a category (`+` shows sub-groups).
   **Sentences** shows an English sentence for you to say in German. It unlocks for words you have already learned.
   Nouns are coloured by gender: der blue, die pink, das sand.
2. Say the answer aloud, press **Show answer**, then **Right** or **Wrong**. Count it as Right only if all of it was right.
3. Keys: `Space` show · `W`, `1` or `←` wrong · `C`, `2` or `→` right · `u` undo · `Esc` back.

Scheduling is FSRS (the algorithm in current Anki) with Anki's default steps (1 min, 10 min) and 90% target retention.

## Back up
Progress belongs to one browser on one device. Use **Settings and backup → Export** weekly, and **Import** to move it.

## Fix or add a card
Edit `data/cards.tsv` (tab-separated), then run `python3 tools/build.py`.
Changing the German text of a card restarts its progress.

## Credits
Scheduling by [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) (MIT, see `vendor/`).
