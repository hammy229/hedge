# 14. Ask about tickets the retriever cannot read

Date: 2026-12-22. Status: accepted.

## Context

BM25 indexes lowercase ASCII words, since the public Jiras it was calibrated on are in
English. A ticket written in Japanese, Russian or Hindi has no such words. It matches no
earlier issue, so every score feature says "new", and the clear gate cleared it with a
score of about 0.99 at every budget on the dial, 2% included. That held even for a ticket
that repeated an earlier one word for word: the copy check normalizes to ASCII too, so it
saw two empty texts and called neither a copy.

The guarantee covers tickets like the calibration ones, and almost none are like this.

## Decision

Both gates ask when the ticket's retrieval text has no word BM25 indexes, or when fewer than
half of its letters are A to Z (`readable()` in `app/src/text.js` and `ml/hedge/readable.py`,
with shared cases in `fixtures/readable.json`). Accented Latin text such as Spanish or
Vietnamese passes; an English ticket that quotes one Japanese label passes.

## Results

`python -m hedge.readable ../data/corpus.pkl ../data/rows-v2-fresh.jsonl --policy ../app/src/policy.js`,
without Mojang:

| Split | Tickets | Unreadable | Duplicates among them |
|---|---:|---:|---:|
| Calibration | 14,107 | 24 | 0 |
| Test | 13,265 | 50 | 0 |

Certified again with those calibration tickets counted as asked, the thresholds at 3.5% and
5% are unchanged, and at 2%, 2.5% and 3% each rises by less than 0.001 (3%: 0.95726 to
0.95763). The installed policy is kept: the rule only turns clears into asks, so it cannot
raise the error rate among cleared tickets of the calibrated kind, and it removes a kind the
calibration never covered.

## Consequences

- A team filing tickets in a non-Latin script gets "Needs a person" with the reason, instead
  of confident clears.
- Supporting such teams needs a retriever that reads their script and a calibration set in
  it. That is out of scope for the BM25 build.
