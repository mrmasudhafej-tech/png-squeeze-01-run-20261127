# png-squeeze-01-run-20261127

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/mrmasudhafej-tech/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/mrmasudhafej-tech/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

# png-squeeze

A lossless PNG re-encoder for the make.fun bounty "Squeeze screenshots
into the smallest PNG, 27 November 2026".

`main.ts` (Node 22, built-in modules only) reads each
`/input/<id>/image.png` and writes the smallest PNG it can to
`/output/<id>/image.png`, pixel-for-pixel identical. It tries every
lossless colour-type reduction the image allows (adjacency-ordered
palette, grey / grey+alpha, RGB, RGBA), and for each one tries a fixed
set of row-filter strategies — None, Sub, Up, Paeth, plus a per-row
entropy-cost choice — keeping whichever zlib level-9 stream is
smallest. Output PNGs hold only IHDR, PLTE, tRNS, IDAT and IEND, at
bit depth 8, not interlaced. The program is deterministic: fixed
strategy sets and tie-breaks, no clock or environment-dependent
branching.

Local run on the practice set:

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

See `BUILD-LOG.md` for the approach and the practice-set results.
