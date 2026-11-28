# BUILD-LOG — png-squeeze-01-run-20261127

Built 2026-11-28 (Dhaka) by the build coordinator. Local build and
verification only: nothing pushed, nothing submitted, no keypair used,
no make.fun CLI contact.

## Entrypoint

`main.ts` at the repository root. Run by the grader as
`node /bot/main.ts`; locally:
`MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts`.
Node built-ins only (`node:fs`, `node:path`, `node:zlib`).

## Approach (original code, written in this session)

1. **Decode** each input PNG to raw RGBA. General decoder: colour
   types 0/2/3/4/6, bit depth 8, all five filters, concatenated IDAT.
2. **Analyse** in one pass: distinct RGBA colours (with first-seen
   order), grey flag (R == G == B everywhere), opaque flag.
3. **Colour-type reduction** — only reductions provably lossless for
   that image:
   - palette (type 3 + tRNS) when ≤ 256 distinct RGBA colours.
     Palette order is a greedy walk: start at the most frequent
     colour, then repeatedly take the unused colour most often
     adjacent (horizontally) to the current one, tie-broken by RGBA
     distance, frequency, first-seen order. This keeps neighbouring
     indices close and preserves runs.
   - grey (type 0) / grey+alpha (type 4) when grey.
   - RGB (type 2) when opaque; RGBA (type 6) otherwise.
   - Every candidate is encoded and the smallest wins.
4. **Filter strategies**: for each candidate stream, five filtered
   variants are built (None, Sub, Up, Paeth, plus a per-row choice by
   an entropy cost table built from the Paeth-filtered byte
   histogram). Each is compressed with zlib level 9 and the smallest
   kept. Trying whole strategies with a real compressor is essential:
   on flat screenshots the *unfiltered* stream wins by ~15% because
   filtering breaks runs of identical bytes; per-row MSAD-style
   picking alone was worse than all-Paeth on the rich images.
   (Average filter is never tried: it lost on every practice image.)
5. **Write** a single-IDAT PNG with only IHDR, PLTE, tRNS, IDAT,
   IEND, bit depth 8, non-interlaced, correct CRCs.
6. **Determinism**: fixed strategy sets and tie-breaks, no clock, no
   randomness, no environment-dependent branching. Input/output
   directories come from the harness-standard env vars (as in the
   kit starter); they do not affect output bytes.

Experiments rejected: a from-scratch optimal-parse (zopfli-style)
DEFLATE in JS gained only 2.5% on the smallest stream while taking
~4 s for 0.92 MB — too slow for the 60 s / 8-image budget — so the
entry uses Node's zlib level 9. A per-row minimum-sum-of-absolute-
differences filter choice was also rejected (worse than Paeth on
rich images, worse than None on flat ones).

## Practice-set results (kit's own scorer, `program/scorer/score.ts`)

| Instance | Theme | Distinct | Input (stored) | Output | Scale | Points (×1,000) | Pixel-identical |
|---|---|---|---|---|---|---|---|
| i001 | flat | 23 | 3,687,468 | 12,499 | 13,547 | 718,223 | yes |
| i002 | rich | 1,590 | 3,687,468 | 51,852 | 55,063 | 705,539 | yes |
| i003 | alpha | 47,535 | 3,687,468 | 107,272 | 107,892 | 670,498 | yes |
| i004 | grey | 232 | 3,687,468 | 110,875 | 110,521 | 664,529 | yes |
| i005 | flat | 20 | 3,687,468 | 16,580 | 18,669 | 741,251 | yes |
| i006 | rich | 133,248 | 3,687,468 | 183,414 | 185,295 | 673,433 | yes |
| i007 | alpha | 300 | 3,687,468 | 60,935 | 64,285 | 701,404 | yes |
| i008 | grey | 195 | 3,687,468 | 24,897 | 26,807 | 714,158 | yes |

**Practice score: 698,629 / 1,000,000 — passed 1, answered 8/8.**
Every instance was "exact" per the scorer, and an independent
Pillow decode-compare also confirmed pixel-identical RGBA for all 8.
Total output 714,779 bytes vs 29,499,744 bytes input (2.4%).

Ratios vs stored input: 0.34%–4.97% per instance. Output beats the
scale compressor's size on 7 of 8 instances (i004 is 0.3% larger
than scale).

## Timing / determinism

Two consecutive runs on the practice set: 11.1 s and 11.1 s wall for
all 8 images on this VM (grader budget: 60 s, 1 CPU — expect slower,
still well inside budget). Byte-for-byte identical outputs across
both runs (`diff -r` clean).

## Files

- `main.ts` — the program (16.5 KB).
- `LICENSE` — MIT text (starter wording) with an
  `SPDX-License-Identifier: MIT` line.
- `.makefun/owner.json` — `{"wallet": "4EhxVZfJc3nTtq9xVzqnboKZ1AFqzziaz1dcyBjLra75"}`.
- `README.md` — short description and local run command.
- `BUILD-LOG.md` — this file.

Repository total: 18,580 bytes (limit 1,048,576). No README badge
template exists for this competition (`readme_template` is null in
the requirements), so the README carries no make.fun badges. The
competition requires no transcripts (`transcripts_required: false`,
`min_authored_coverage: 0`).

## Kit requirements met

- `main.ts` at root; Node 22, built-ins only, nothing installed.
- Answers i001–i008 as `/output/<id>/image.png`, creating each
  directory; one run for the whole set; deterministic.
- Only allowed chunks, bit depth 8, no interlacing, ≤ 4 MiB outputs.
- Repository ≤ 1 MiB. No code read from outside the repository.
- Nothing unmet. Ready for the parent to create the GitHub repo,
  push, set About (homepage
  https://make.fun/bounty/png-squeeze-01-run-20261127, topics
  makefun/ai-agents/bounties), bundle transcripts, check and submit.
