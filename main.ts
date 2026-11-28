// png-squeeze: a lossless PNG re-encoder.
//
// Reads every /input/<id>/image.png (1280x720 RGBA screenshots stored as
// unfiltered PNGs) and writes the smallest PNG it can for each one to
// /output/<id>/image.png, without changing a single pixel channel.
//
// How it works, per image:
//  1. Decode the input PNG to raw RGBA (all five PNG filters, colour
//     types 0/2/3/4/6 at bit depth 8 are understood).
//  2. Analyse the pixels in one pass: distinct colours, whether the
//     image is grey (R == G == B everywhere) and whether every pixel is
//     opaque. From that, build every colour-type reduction that is
//     provably lossless for this image:
//       - palette (type 3 + tRNS) when there are at most 256 distinct
//         RGBA colours; the palette is ordered by a greedy walk that
//         follows the colours most often adjacent in the image, which
//         keeps neighbouring indices close and preserves long runs;
//       - grey (type 0) or grey+alpha (type 4) when the image is grey;
//       - RGB (type 2) when every pixel is opaque;
//       - RGBA (type 6) as the always-valid fallback.
//  3. For each candidate byte stream, choose row filters from a fixed
//     strategy set {None, Sub, Up, Paeth, per-row entropy-cost} and keep
//     the strategy whose zlib level-9 stream is smallest. Trying whole
//     strategies with a real compressor matters here: on flat
//     screenshots the unfiltered stream wins by a wide margin because
//     it preserves runs of identical bytes that filtering would break.
//  4. Write a single-IDAT PNG holding only IHDR, PLTE, tRNS, IDAT and
//     IEND, bit depth 8, not interlaced, with correct CRCs.
//
// The program is fully deterministic: fixed strategy sets, fixed
// tie-breaks, no clock, no environment-dependent branching, no I/O
// outside /input, /output and its own source. It uses only Node.js
// built-in modules.
//
// Local run on the practice set:
//   mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- CRC32

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// ---------------------------------------------------------------- decode

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// Decode an 8-bit, non-interlaced PNG into { width, height, rgba } where
// rgba holds width * height * 4 bytes in RGBA order.
function decodePng(buf) {
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idatParts = [];
  let palette = null;
  let trns = null;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    }
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idatParts));
  const channels = CHANNELS[colorType];
  const rowBytes = width * channels;
  const rgba = Buffer.alloc(width * height * 4);
  const prev = Buffer.alloc(rowBytes);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const row = raw.subarray(p, p + rowBytes);
    p += rowBytes;
    const cur = Buffer.alloc(rowBytes);
    const bpp = channels;
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) v = (v + paethPredictor(a, b, c)) & 255;
      cur[i] = v;
    }
    const base = y * width * 4;
    for (let x = 0; x < width; x++) {
      const o = base + x * 4;
      if (colorType === 6) {
        rgba[o] = cur[x * 4];
        rgba[o + 1] = cur[x * 4 + 1];
        rgba[o + 2] = cur[x * 4 + 2];
        rgba[o + 3] = cur[x * 4 + 3];
      } else if (colorType === 2) {
        rgba[o] = cur[x * 3];
        rgba[o + 1] = cur[x * 3 + 1];
        rgba[o + 2] = cur[x * 3 + 2];
        rgba[o + 3] = 255;
      } else if (colorType === 0) {
        rgba[o] = cur[x];
        rgba[o + 1] = cur[x];
        rgba[o + 2] = cur[x];
        rgba[o + 3] = 255;
      } else if (colorType === 4) {
        rgba[o] = cur[x * 2];
        rgba[o + 1] = cur[x * 2];
        rgba[o + 2] = cur[x * 2];
        rgba[o + 3] = cur[x * 2 + 1];
      } else {
        const idx = cur[x];
        rgba[o] = palette[idx * 3];
        rgba[o + 1] = palette[idx * 3 + 1];
        rgba[o + 2] = palette[idx * 3 + 2];
        rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
    prev.set(cur);
  }
  return { width, height, rgba };
}

// ---------------------------------------------------------------- analysis

function colourKey(r, g, b, a) {
  return (((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
}

function analyse(rgba, width, height) {
  const counts = new Map();
  const firstSeen = new Map();
  let order = 0;
  let grey = true;
  let opaque = true;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];
    if (r !== g || g !== b) grey = false;
    if (a !== 255) opaque = false;
    const key = colourKey(r, g, b, a);
    const entry = counts.get(key);
    if (entry === undefined) {
      counts.set(key, 1);
      firstSeen.set(key, order++);
    } else {
      counts.set(key, entry + 1);
    }
  }
  return { counts, firstSeen, grey, opaque };
}

// Order palette entries by walking from the most frequent colour to the
// unused colour most often sitting next to the current one in the image
// (ties: closer in RGBA space, then more frequent, then first seen).
// Neighbouring pixels then usually get neighbouring indices, which
// keeps both raw runs and filtered deltas small.
function orderPalette(rgba, width, counts, firstSeen) {
  const adjacency = new Map();
  const height = rgba.length / (width * 4);
  for (let y = 0; y < height; y++) {
    let prevKey = -1;
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = rowStart + x * 4;
      const key = colourKey(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
      if (prevKey >= 0 && prevKey !== key) {
        const pair = prevKey < key ? prevKey + ',' + key : key + ',' + prevKey;
        adjacency.set(pair, (adjacency.get(pair) || 0) + 1);
      }
      prevKey = key;
    }
  }
  const byFrequency = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || firstSeen.get(a[0]) - firstSeen.get(b[0]),
  ).map((e) => e[0]);
  const remaining = new Set(byFrequency);
  const order = [];
  let current = byFrequency[0];
  order.push(current);
  remaining.delete(current);
  const components = (key) => [
    (key >>> 24) & 255,
    (key >>> 16) & 255,
    (key >>> 8) & 255,
    key & 255,
  ];
  while (remaining.size > 0) {
    const [cr, cg, cb, ca] = components(current);
    let bestKey = -1;
    let bestAdj = -1;
    let bestDist = Infinity;
    let bestCount = -1;
    let bestFirst = Infinity;
    for (const key of remaining) {
      const pair = current < key ? current + ',' + key : key + ',' + current;
      const adj = adjacency.get(pair) || 0;
      const [r, g, b, a] = components(key);
      const dist =
        Math.abs(r - cr) + Math.abs(g - cg) + Math.abs(b - cb) + Math.abs(a - ca);
      const count = counts.get(key);
      const first = firstSeen.get(key);
      if (
        adj > bestAdj ||
        (adj === bestAdj && dist < bestDist) ||
        (adj === bestAdj && dist === bestDist && count > bestCount) ||
        (adj === bestAdj && dist === bestDist && count === bestCount && first < bestFirst)
      ) {
        bestKey = key;
        bestAdj = adj;
        bestDist = dist;
        bestCount = count;
        bestFirst = first;
      }
    }
    order.push(bestKey);
    remaining.delete(bestKey);
    current = bestKey;
  }
  return order;
}

// ---------------------------------------------------------------- candidates

function buildCandidates(rgba, width, height, info) {
  const candidates = [];
  const pixelCount = width * height;
  if (info.counts.size <= 256) {
    const order = orderPalette(rgba, width, info.counts, info.firstSeen);
    const indexOf = new Map();
    order.forEach((key, idx) => indexOf.set(key, idx));
    const stream = Buffer.alloc(pixelCount);
    for (let p = 0, i = 0; i < rgba.length; i += 4, p++) {
      stream[p] = indexOf.get(colourKey(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]));
    }
    const plte = Buffer.alloc(order.length * 3);
    const trns = Buffer.alloc(order.length);
    let needsTrns = false;
    order.forEach((key, j) => {
      plte[j * 3] = (key >>> 24) & 255;
      plte[j * 3 + 1] = (key >>> 16) & 255;
      plte[j * 3 + 2] = (key >>> 8) & 255;
      trns[j] = key & 255;
      if ((key & 255) !== 255) needsTrns = true;
    });
    let trnsLen = trns.length;
    while (trnsLen > 0 && trns[trnsLen - 1] === 255) trnsLen--;
    candidates.push({
      colorType: 3,
      bpp: 1,
      stream,
      plte,
      trns: needsTrns ? trns.subarray(0, Math.max(trnsLen, 1)) : null,
    });
  }
  if (info.grey) {
    if (info.opaque) {
      const stream = Buffer.alloc(pixelCount);
      for (let p = 0, i = 0; i < rgba.length; i += 4, p++) stream[p] = rgba[i];
      candidates.push({ colorType: 0, bpp: 1, stream, plte: null, trns: null });
    } else {
      const stream = Buffer.alloc(pixelCount * 2);
      for (let p = 0, i = 0; i < rgba.length; i += 4) {
        stream[p++] = rgba[i];
        stream[p++] = rgba[i + 3];
      }
      candidates.push({ colorType: 4, bpp: 2, stream, plte: null, trns: null });
    }
  } else if (info.opaque) {
    const stream = Buffer.alloc(pixelCount * 3);
    for (let p = 0, i = 0; i < rgba.length; i += 4) {
      stream[p++] = rgba[i];
      stream[p++] = rgba[i + 1];
      stream[p++] = rgba[i + 2];
    }
    candidates.push({ colorType: 2, bpp: 3, stream, plte: null, trns: null });
  } else if (info.counts.size > 256) {
    candidates.push({ colorType: 6, bpp: 4, stream: rgba, plte: null, trns: null });
  }
  return candidates;
}

// ---------------------------------------------------------------- filters

// Write one filtered row into `out` (length rowBytes).
function filterInto(row, prev, bpp, filter, out) {
  const n = row.length;
  if (filter === 0) {
    out.set(row);
    return;
  }
  for (let i = 0; i < n; i++) {
    const a = i >= bpp ? row[i - bpp] : 0;
    const b = prev ? prev[i] : 0;
    const c = i >= bpp && prev ? prev[i - bpp] : 0;
    let pred;
    if (filter === 1) pred = a;
    else if (filter === 2) pred = b;
    else pred = paethPredictor(a, b, c);
    out[i] = (row[i] - pred) & 255;
  }
}

const FIXED_FILTERS = [0, 1, 2, 4];

// Build the filtered streams for the fixed strategies plus one per-row
// strategy chosen by an entropy cost table derived from the Paeth
// filtered bytes of this stream. Returns [{ filter, bytes }, ...].
function strategyStreams(stream, width, height, bpp) {
  const rowBytes = width * bpp;
  const stride = rowBytes + 1;
  const outLen = height * stride;
  // Pass 1: histogram of Paeth-filtered bytes -> integer bit-cost table.
  const hist = new Float64Array(256);
  const tmp = Buffer.alloc(rowBytes);
  let prev = null;
  for (let y = 0; y < height; y++) {
    const row = stream.subarray(y * rowBytes, (y + 1) * rowBytes);
    filterInto(row, prev, bpp, 4, tmp);
    for (let i = 0; i < rowBytes; i++) hist[tmp[i]]++;
    prev = row;
  }
  const total = rowBytes * height;
  const cost = new Int32Array(256);
  for (let b = 0; b < 256; b++) {
    cost[b] = Math.round(-Math.log2((hist[b] + 1) / (total + 256)) * 256);
  }
  // Pass 2: compute the four filter variants once per row, score them
  // with the cost table, and assemble every strategy stream.
  const variants = FIXED_FILTERS.map(() => Buffer.alloc(rowBytes));
  const outputs = FIXED_FILTERS.map(() => Buffer.alloc(outLen));
  const costOut = Buffer.alloc(outLen);
  const choices = new Int8Array(height);
  prev = null;
  for (let y = 0; y < height; y++) {
    const row = stream.subarray(y * rowBytes, (y + 1) * rowBytes);
    const o = y * stride;
    let bestFilter = 0;
    let bestScore = Infinity;
    for (let k = 0; k < FIXED_FILTERS.length; k++) {
      const f = FIXED_FILTERS[k];
      const variant = variants[k];
      filterInto(row, prev, bpp, f, variant);
      outputs[k][o] = f;
      outputs[k].set(variant, o + 1);
      let score = 0;
      for (let i = 0; i < rowBytes; i++) score += cost[variant[i]];
      if (score < bestScore) {
        bestScore = score;
        bestFilter = f;
      }
    }
    choices[y] = bestFilter;
    costOut[o] = bestFilter;
    const bestVariant = variants[FIXED_FILTERS.indexOf(bestFilter)];
    costOut.set(bestVariant, o + 1);
    prev = row;
  }
  const strategies = FIXED_FILTERS.map((f, k) => ({ filter: f, bytes: outputs[k] }));
  // The cost strategy duplicates a fixed one when it picks one filter
  // for every row; skip the redundant compression in that case.
  let uniform = true;
  for (let y = 1; y < height; y++) {
    if (choices[y] !== choices[0]) {
      uniform = false;
      break;
    }
  }
  if (!uniform) strategies.push({ filter: -1, bytes: costOut });
  return strategies;
}

// ---------------------------------------------------------------- encode

function encodePng(width, height, candidate) {
  let best = null;
  for (const strategy of strategyStreams(candidate.stream, width, height, candidate.bpp)) {
    const compressed = deflateSync(strategy.bytes, { level: 9 });
    if (best === null || compressed.length < best.length) best = compressed;
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = candidate.colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const parts = [sig, chunk('IHDR', ihdr)];
  if (candidate.plte) parts.push(chunk('PLTE', candidate.plte));
  if (candidate.trns) parts.push(chunk('tRNS', candidate.trns));
  parts.push(chunk('IDAT', best));
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------- main

for (const id of readdirSync(INPUT_DIR, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort()) {
  const { width, height, rgba } = decodePng(
    readFileSync(join(INPUT_DIR, id, 'image.png')),
  );
  const info = analyse(rgba, width, height);
  const candidates = buildCandidates(rgba, width, height, info);
  let bestPng = null;
  for (const candidate of candidates) {
    const png = encodePng(width, height, candidate);
    if (bestPng === null || png.length < bestPng.length) bestPng = png;
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'image.png'), bestPng);
}
