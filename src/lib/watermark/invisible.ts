/**
 * Invisible watermark: hides a small payload (which document a signature was
 * protected for, and when) in the signature image itself, so it can be read
 * back from a saved PDF. Independent of the visible watermark, and of
 * everything else in the app: pixels in, pixels out. Export hides it
 * (protect.ts); the Verify page (lib/pdf/signatureMarks.ts) and the signature
 * upload (SignatureCreator) read it, both through read.ts;
 * findInvisible, which looks for it in a screenshot, isn't used by the app yet.
 *
 * How it works. The image is divided into a grid of nearly square blocks,
 * whatever its size in pixels, and each block's paper (not its ink) carries a
 * few low-frequency DCT patterns, a level or three darker or lighter than a
 * faint tint. On a transparent signature that's done with nearly transparent
 * black, so it shows up the same on any light page. The sign of each pattern
 * is a "chip": some are fixed (pilots, which say where the grid is), the rest
 * carry the payload, spread by a convolutional code and repeated.
 *
 * It isn't a cryptographic signature: the scheme is public, so someone
 * determined can remove a mark, or write one.
 */

export interface InvisiblePayload {
  /** The first 12 hex digits (48 bits) of the document's id. */
  documentTag: string;
  /** When the signature was protected, to the minute. */
  signedAt: Date;
}

/** Pixels in any size: RGBA, as from getImageData. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Payload: 48-bit document tag + 28-bit minutes since 2020 + 24-bit CRC

const EPOCH = Date.UTC(2020, 0, 1);
const TAG_BITS = 48;
const TIME_BITS = 28;
const CRC_BITS = 24;
const PAYLOAD_BITS = TAG_BITS + TIME_BITS + CRC_BITS;

/** A document id as the payload stores it. */
export function documentTag(documentId: string): string {
  return documentId.replace(/[^0-9a-f]/gi, '').toLowerCase().slice(0, TAG_BITS / 4).padEnd(TAG_BITS / 4, '0');
}

function crc24(bits: number[]): number {
  let crc = 0xb704ce;
  for (const bit of bits) {
    const top = ((crc >> 23) & 1) ^ bit;
    crc = (crc << 1) & 0xffffff;
    if (top) crc ^= 0x864cfb;
  }
  return crc;
}

function numberBits(value: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => Math.floor(value / 2 ** (count - 1 - i)) % 2);
}

const bitsNumber = (bits: number[]) => bits.reduce((n, b) => n * 2 + b, 0);

function payloadBits(payload: InvisiblePayload): number[] {
  const minutes = Math.max(0, Math.min(2 ** TIME_BITS - 1, Math.floor((payload.signedAt.getTime() - EPOCH) / 60_000)));
  const bits = [...numberBits(parseInt(documentTag(payload.documentTag), 16), TAG_BITS), ...numberBits(minutes, TIME_BITS)];
  return [...bits, ...numberBits(crc24(bits), CRC_BITS)];
}

function readPayload(bits: number[]): InvisiblePayload | null {
  const body = bits.slice(0, TAG_BITS + TIME_BITS);
  if (crc24(body) !== bitsNumber(bits.slice(TAG_BITS + TIME_BITS, PAYLOAD_BITS))) return null;
  return {
    documentTag: bitsNumber(body.slice(0, TAG_BITS)).toString(16).padStart(TAG_BITS / 4, '0'),
    signedAt: new Date(EPOCH + bitsNumber(body.slice(TAG_BITS)) * 60_000),
  };
}

// ---------------------------------------------------------------------------
// Convolutional code: rate 1/2, constraint length 7, tail-terminated

const GENERATORS = [0o171, 0o133];
const MEMORY = 6;
const STATES = 1 << MEMORY;
const CODED_BITS = (PAYLOAD_BITS + MEMORY) * 2;

const parity = (n: number) => {
  let p = 0;
  for (; n; n >>= 1) p ^= n & 1;
  return p;
};
/** Output pair (two bits) for each 7-bit register. */
const OUTPUTS = Array.from({ length: STATES * 2 }, (_, register) => GENERATORS.map((g) => parity(register & g)));

function encode(bits: number[]): number[] {
  const out: number[] = [];
  let state = 0;
  for (const bit of [...bits, ...new Array<number>(MEMORY).fill(0)]) {
    const register = (bit << MEMORY) | state;
    out.push(...OUTPUTS[register]);
    state = register >> 1;
  }
  return out;
}

/** Soft-decision Viterbi. `soft[i]` is positive for a coded 1, its size how sure that is. */
function decode(soft: Float64Array): number[] {
  const steps = CODED_BITS / 2;
  let metric = new Float64Array(STATES).fill(-Infinity);
  metric[0] = 0;
  const from: Uint8Array[] = [];
  for (let t = 0; t < steps; t++) {
    const next = new Float64Array(STATES).fill(-Infinity);
    const back = new Uint8Array(STATES);
    for (let state = 0; state < STATES; state++) {
      if (metric[state] === -Infinity) continue;
      for (let bit = 0; bit <= (t < PAYLOAD_BITS ? 1 : 0); bit++) {
        const register = (bit << MEMORY) | state;
        const [a, b] = OUTPUTS[register];
        const m = metric[state] + (a ? soft[2 * t] : -soft[2 * t]) + (b ? soft[2 * t + 1] : -soft[2 * t + 1]);
        const to = register >> 1;
        if (m > next[to]) {
          next[to] = m;
          back[to] = state;
        }
      }
    }
    metric = next;
    from.push(back);
  }
  const bits: number[] = [];
  let state = 0;
  for (let t = steps - 1; t >= 0; t--) {
    bits.push(state >> (MEMORY - 1));
    state = from[t][state];
  }
  return bits.reverse().slice(0, PAYLOAD_BITS);
}

// ---------------------------------------------------------------------------
// The grid of blocks and the chips in it

/** About how many blocks an image gets, however it's shaped. */
const TARGET_BLOCKS = 200;
/** DCT patterns in each block, as [across, down] frequencies. The first ones are pilots. */
const PATTERNS = [[1, 1], [0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1]] as const;
const PILOTS = 1;
const DATA_PER_BLOCK = PATTERNS.length - PILOTS;

interface Grid {
  columns: number;
  rows: number;
}

export function gridFor(width: number, height: number): Grid {
  const rows = Math.max(4, Math.min(20, Math.round(Math.sqrt((TARGET_BLOCKS * height) / width))));
  return { rows, columns: Math.max(4, Math.min(50, Math.round((rows * width) / height))) };
}

/** A fixed, scrambled number for a place in the grid. */
function scramble(a: number, b: number): number {
  let h = Math.imul(a + 0x9e37, 0x85ebca6b) ^ Math.imul(b + 0x79b9, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Where each data chip's coded bit is: a fixed shuffle, so damage in one place spreads over the message. */
const SHUFFLE = (() => {
  const order = Array.from({ length: CODED_BITS }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = scramble(i, 77) % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
})();

const chipSign = (block: number, pattern: number) => (scramble(block, pattern + 1) & 1 ? 1 : -1);

/** The coded bit a data pattern carries. */
const chipBit = (block: number, pattern: number) =>
  SHUFFLE[(block * DATA_PER_BLOCK + (pattern - PILOTS)) % CODED_BITS];

const wave = (frequency: number, t: number) => Math.cos(Math.PI * frequency * t);

// ---------------------------------------------------------------------------
// Embedding

/**
 * The tint's strength, in levels out of 255 at its darkest. 6 also survives
 * small JPEG screenshots, but shows as a faint mottling on a good screen.
 */
export const DEFAULT_STRENGTH = 4;

/** At least this many grains of dither across a block. */
const DITHER_CELLS = 16;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Returns the image with the payload hidden in it. */
export function embedInvisible(image: Pixels, payload: InvisiblePayload, strength = DEFAULT_STRENGTH): Pixels {
  const { width, height } = image;
  const { columns, rows } = gridFor(width, height);
  const coded = encode(payloadBits(payload));
  const data = new Uint8ClampedArray(image.data);

  // Each block's pattern, scaled so a typical peak uses the whole range.
  const signs: number[][] = [];
  for (let block = 0; block < columns * rows; block++) {
    signs.push(PATTERNS.map((_, p) => chipSign(block, p) * (p < PILOTS ? 1 : coded[chipBit(block, p)] ? 1 : -1)));
  }
  const gain = strength / 2 / Math.sqrt(PATTERNS.length);
  const used = PATTERNS.length;
  const across = waves(width, 0, width / columns, columns, 0, used);
  const down = waves(height, 0, height / rows, rows, 1, used);
  // The dither's grain: coarser in a large image, where fine grain would only make the file bigger.
  const grain = Math.max(1, Math.floor(height / rows / DITHER_CELLS));

  for (let y = 0; y < height; y++) {
    const v = ((y + 0.5) / height) * rows;
    const row = Math.min(rows - 1, Math.floor(v));
    for (let x = 0; x < width; x++) {
      const u = ((x + 0.5) / width) * columns;
      const column = Math.min(columns - 1, Math.floor(u));
      const chips = signs[row * columns + column];
      let sum = 0;
      for (let p = 0; p < used; p++) sum += chips[p] * across[x * used + p] * down[y * used + p];
      // Fades in from the edges, so the tint has no outline.
      const edge = Math.min(u, columns - u, v, rows - v) / 0.75;
      const darker = clamp(strength / 2 + sum * gain * 1.4, 0, strength) * Math.min(1, edge);
      // Fractions are dithered (a fixed pattern), not rounded away.
      const level = Math.floor(darker + (scramble(Math.floor(x / grain), Math.floor(y / grain)) % 1024) / 1024);
      if (level === 0) continue;
      const i = (y * width + x) * 4;
      const alpha = data[i + 3];
      // Black at a low opacity, laid over what's there.
      const over = level / 255;
      const outAlpha = over + (alpha / 255) * (1 - over);
      const keep = ((alpha / 255) * (1 - over)) / outAlpha;
      data[i] = data[i] * keep;
      data[i + 1] = data[i + 1] * keep;
      data[i + 2] = data[i + 2] * keep;
      data[i + 3] = Math.round(outAlpha * 255);
    }
  }
  return { data, width, height };
}

// ---------------------------------------------------------------------------
// Reading

/** Brightness on white paper, 0 to 255. */
function luminance(image: Pixels): Float32Array {
  const { data, width, height } = image;
  const out = new Float32Array(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    const a = data[j + 3] / 255;
    out[i] = (0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]) * a + 255 * (1 - a);
  }
  return out;
}

/** How far below the paper's brightness a pixel counts as ink. */
const INK_DEPTH = 14;

/** The paper's brightness in part of an image: the upper quartile, as a signature is mostly paper. */
function paperLevel(light: Float32Array, width: number, x0: number, x1: number, y0: number, y1: number): number {
  const histogram = new Uint32Array(256);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) histogram[Math.min(255, Math.round(light[y * width + x]))]++;
  }
  const quarter = (x1 - x0) * (y1 - y0) * 0.25;
  let seen = 0;
  let paper = 255;
  for (; paper > 0 && seen < quarter; paper--) seen += histogram[paper];
  return paper;
}

/**
 * 1 for paper, 0 for ink and the pixels beside it (soft edges, JPEG ringing).
 * The paper's brightness is worked out for each of `parts` areas across and
 * down, so a photo's uneven light isn't taken for ink.
 */
function paperMask(light: Float32Array, width: number, height: number, parts: Grid = { columns: 1, rows: 1 }): Uint8Array {
  const columnAt = (x: number) => Math.min(parts.columns - 1, Math.floor((x * parts.columns) / width));
  const levels: number[] = [];
  for (let row = 0; row < parts.rows; row++) {
    for (let column = 0; column < parts.columns; column++) {
      const [x0, x1] = [column, column + 1].map((c) => Math.round((c * width) / parts.columns));
      const [y0, y1] = [row, row + 1].map((r) => Math.round((r * height) / parts.rows));
      levels.push(paperLevel(light, width, x0, x1, y0, y1));
    }
  }
  const mask = new Uint8Array(light.length).fill(1);
  for (let y = 0; y < height; y++) {
    const row = Math.min(parts.rows - 1, Math.floor((y * parts.rows) / height)) * parts.columns;
    for (let x = 0; x < width; x++) {
      if (light[y * width + x] >= levels[row + columnAt(x)] - INK_DEPTH) continue;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) mask[yy * width + xx] = 0;
      }
    }
  }
  return mask;
}

/** Where the signature's box is in an image, in pixels (fractions allowed). */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Each pattern's wave (along axis 0 or 1) at each pixel of a row or column. */
function waves(length: number, start: number, block: number, blocks: number, axis: 0 | 1, used: number): Float32Array {
  const out = new Float32Array(length * used);
  for (let i = 0; i < length; i++) {
    const at = (i + 0.5 - start) / block;
    if (at < 0 || at >= blocks) continue;
    for (let p = 0; p < used; p++) out[i * used + p] = wave(PATTERNS[p][axis], at - Math.floor(at));
  }
  return out;
}

interface Reading {
  payload: InvisiblePayload | null;
  /** How well the pilots fit, about 0 for no mark (a z-score). */
  pilotScore: number;
}

/** Reads the grid laid over `box`: the pilots, and the payload too unless `pilotsOnly`. */
function readAt(
  light: Float32Array,
  mask: Uint8Array,
  imageWidth: number,
  imageHeight: number,
  box: Box,
  grid: Grid,
  pilotsOnly = false,
): Reading {
  const { columns, rows } = grid;
  const used = pilotsOnly ? PILOTS : PATTERNS.length;
  // Each pattern is one wave across times one down, so the waves are worked out once per column and row of pixels.
  const across = waves(imageWidth, box.x, box.width / columns, columns, 0, used);
  const down = waves(imageHeight, box.y, box.height / rows, rows, 1, used);
  const dot = new Float64Array(used);
  const waveSum = new Float64Array(used);
  const waveEnergy = new Float64Array(used);
  const soft = new Float64Array(CODED_BITS);
  let pilot = 0;
  let pilotEnergy = 0;

  for (let row = 0; row < rows; row++) {
    const top = box.y + (box.height * row) / rows;
    const blockHeight = box.height / rows;
    for (let column = 0; column < columns; column++) {
      const left = box.x + (box.width * column) / columns;
      const blockWidth = box.width / columns;
      const block = row * columns + column;

      const x0 = Math.max(0, Math.ceil(left - 0.5));
      const x1 = Math.min(imageWidth - 1, Math.ceil(left + blockWidth - 0.5) - 1);
      const y0 = Math.max(0, Math.ceil(top - 0.5));
      const y1 = Math.min(imageHeight - 1, Math.ceil(top + blockHeight - 0.5) - 1);
      let count = 0;
      let total = 0;
      let squares = 0;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * imageWidth + x;
          if (!mask[i]) continue;
          count++;
          total += light[i];
          squares += light[i] * light[i];
        }
      }
      if (count < 6) continue;
      const mean = total / count;
      const variance = squares / count - mean * mean;

      dot.fill(0);
      waveSum.fill(0);
      waveEnergy.fill(0);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * imageWidth + x;
          if (!mask[i]) continue;
          const darker = mean - light[i];
          for (let p = 0; p < used; p++) {
            const w = across[x * used + p] * down[y * used + p];
            dot[p] += darker * w;
            waveSum[p] += w;
            waveEnergy[p] += w * w;
          }
        }
      }
      for (let p = 0; p < used; p++) {
        // Noisy blocks (a texture, a neighbour's edge) count for less.
        const energy = (waveEnergy[p] - (waveSum[p] * waveSum[p]) / count) * (variance + 0.5);
        if (energy <= 1e-6) continue;
        const value = (dot[p] / (variance + 0.5)) * chipSign(block, p);
        if (p < PILOTS) {
          pilot += value;
          pilotEnergy += energy / (variance + 0.5) ** 2;
        } else {
          soft[chipBit(block, p)] += value;
        }
      }
    }
  }
  return {
    payload: pilotsOnly ? null : readPayload(decode(soft)),
    pilotScore: pilotEnergy > 0 ? pilot / Math.sqrt(pilotEnergy) : 0,
  };
}

/** Reads the mark from an image that is the whole signature, at any size (a PDF's image object). */
export function readInvisible(image: Pixels): Reading {
  const light = luminance(image);
  const { width, height } = image;
  const grid = gridFor(width, height);
  const mask = paperMask(light, width, height, grid);
  const read = (pilotsOnly: boolean) => readAt(light, mask, width, height, { x: 0, y: 0, width, height }, grid, pilotsOnly);
  // Most pictures carry no mark, which the pilots alone show.
  const pilots = read(true);
  return pilots.pilotScore < MIN_WHOLE_PILOT_SCORE ? pilots : read(false);
}

/** The pilots' score a whole image needs: far above chance in one fixed place, far below a real mark's. */
const MIN_WHOLE_PILOT_SCORE = 3;

export interface FoundMark {
  payload: InvisiblePayload;
  box: Box;
}

function transpose(plane: Float32Array, size: number): void {
  const tile = 32;
  for (let ty = 0; ty < size; ty += tile) {
    for (let tx = ty; tx < size; tx += tile) {
      for (let y = ty; y < ty + tile && y < size; y++) {
        for (let x = tx === ty ? y + 1 : tx; x < tx + tile && x < size; x++) {
          const a = y * size + x;
          const b = x * size + y;
          const held = plane[a];
          plane[a] = plane[b];
          plane[b] = held;
        }
      }
    }
  }
}

/** Fourier transform of a `size` x `size` complex plane, in place (radix-2, unscaled). */
function fft2d(re: Float32Array, im: Float32Array, size: number, inverse: boolean): void {
  const cos = new Float32Array(size / 2);
  const sin = new Float32Array(size / 2);
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = (inverse ? 1 : -1) * Math.sin((2 * Math.PI * i) / size);
  }
  const line = (start: number) => {
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const a = start + i;
        const b = start + j;
        [re[a], re[b]] = [re[b], re[a]];
        [im[a], im[b]] = [im[b], im[a]];
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (half * 2);
      for (let i = 0; i < size; i += half * 2) {
        for (let k = 0; k < half; k++) {
          const a = start + i + k;
          const b = a + half;
          const wr = cos[k * stride];
          const wi = sin[k * stride];
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
  // Columns are done as rows of the transposed plane: much faster than striding through memory.
  for (const last of [false, true]) {
    for (let y = 0; y < size; y++) line(y * size);
    transpose(re, size);
    transpose(im, size);
    if (last) break;
  }
}

/** Pixels per block side the search works at. */
const SEARCH_BLOCK = 4;
/** Step between the sizes tried: about a quarter block of drift at the sides of the grid. */
const SCALE_STEP = 1.03;

/**
 * Finds the mark in a larger image, a screenshot or a crop, without knowing
 * where the signature is or its size there. `shape` is the signature image's
 * width / height.
 */
export function findInvisible(
  image: Pixels,
  shape: number,
  { minHeight = 24, maxHeight = 400 }: { minHeight?: number; maxHeight?: number } = {},
): FoundMark | null {
  const light = luminance(image);
  const mask = paperMask(light, image.width, image.height);
  const grid = gridFor(shape * 1000, 1000);

  // Paper with its slow shading taken out, ink left at zero.
  const flat = flatten(light, mask, image.width, image.height);

  const candidates: { score: number; box: Box }[] = [];
  const templateWidth = grid.columns * SEARCH_BLOCK;
  const templateHeight = grid.rows * SEARCH_BLOCK;
  const template = new Float32Array(templateWidth * templateHeight);
  for (let y = 0; y < templateHeight; y++) {
    for (let x = 0; x < templateWidth; x++) {
      const row = Math.floor(y / SEARCH_BLOCK);
      const column = Math.floor(x / SEARCH_BLOCK);
      const u = (x + 0.5) / SEARCH_BLOCK - column;
      const v = (y + 0.5) / SEARCH_BLOCK - row;
      const block = row * grid.columns + column;
      // Darker where the pilot is positive.
      for (let p = 0; p < PILOTS; p++) {
        template[y * templateWidth + x] -= chipSign(block, p) * wave(PATTERNS[p][0], u) * wave(PATTERNS[p][1], v);
      }
    }
  }

  // The sizes to try, two at a time: the images are real, so one goes in the
  // real part and one in the imaginary part, and their results come out the same way.
  const heights: number[] = [];
  for (let height = minHeight; height <= Math.min(maxHeight, image.height * 1.05); height *= SCALE_STEP) {
    // Wider than the image is fine: the rest was cropped off.
    if (height * shape <= image.width * 1.8) heights.push(height);
  }
  const planeSize = (height: number) => {
    const zoom = templateHeight / height;
    // The far edges wrap round onto each other, which only adds a little noise.
    return 2 ** Math.ceil(Math.log2(Math.max(image.width, image.height) * zoom + SEARCH_BLOCK * 2));
  };
  const spectra = new Map<number, { re: Float32Array; im: Float32Array }>();
  for (let n = 0; n < heights.length; ) {
    const size = planeSize(heights[n]);
    const pair = heights.slice(n, n + 2).filter((height) => planeSize(height) === size);
    n += pair.length;
    if (size > 2048 || size < templateWidth) continue;

    let spectrum = spectra.get(size);
    if (!spectrum) {
      spectrum = { re: new Float32Array(size * size), im: new Float32Array(size * size) };
      for (let y = 0; y < templateHeight; y++) {
        spectrum.re.set(template.subarray(y * templateWidth, (y + 1) * templateWidth), y * size);
      }
      fft2d(spectrum.re, spectrum.im, size, false);
      spectra.set(size, spectrum);
    }

    const planes = [new Float32Array(size * size), new Float32Array(size * size)];
    const zooms = pair.map((height) => ({ x: templateWidth / (height * shape), y: templateHeight / height }));
    pair.forEach((_, i) => {
      const w = Math.min(size, Math.ceil(image.width * zooms[i].x));
      const h = Math.min(size, Math.ceil(image.height * zooms[i].y));
      resample(flat, image.width, image.height, planes[i], w, h, size);
    });
    const [re, im] = planes;
    fft2d(re, im, size, false);
    const t = spectrum;
    for (let i = 0; i < re.length; i++) {
      const r = re[i] * t.re[i] + im[i] * t.im[i];
      im[i] = im[i] * t.re[i] - re[i] * t.im[i];
      re[i] = r;
    }
    fft2d(re, im, size, true);

    pair.forEach((height, i) => {
      const plane = planes[i];
      let best = 0;
      let bestAt = 0;
      let squares = 0;
      for (let j = 0; j < plane.length; j++) {
        squares += plane[j] * plane[j];
        if (plane[j] > best) {
          best = plane[j];
          bestAt = j;
        }
      }
      // Offsets that would push the mark off the far side are before the image instead.
      const wrap = (at: number, length: number) => (at + length * 0.5 > size ? at - size : at);
      const x = wrap(bestAt % size, templateWidth) / zooms[i].x;
      const y = wrap(Math.floor(bestAt / size), templateHeight) / zooms[i].y;
      const score = best / Math.sqrt(squares / plane.length || 1);
      candidates.push({ score, box: { x, y, width: height * shape, height } });
    });
  }
  // Neighbouring sizes find the same spot, so several are fitted, and the
  // payload is only read where the pilots really fit.
  candidates.sort((a, b) => b.score - a.score);
  const fitted = candidates
    .slice(0, 8)
    .map(({ box }) => fitBox(light, mask, image, box, grid))
    .sort((a, b) => b.pilotScore - a.pilotScore);
  for (const { box, pilotScore } of fitted.slice(0, 3)) {
    if (pilotScore < MIN_PILOT_SCORE) break;
    const { payload } = readAt(light, mask, image.width, image.height, box, grid);
    if (payload) return { payload, box };
  }
  return null;
}

/** Chance fits score up to about 5, after picking the best of many places. */
const MIN_PILOT_SCORE = 5;

const NUDGES = [
  [1, 0, 0, 0], [-1, 0, 0, 0], [0, 1, 0, 0], [0, -1, 0, 0],
  [0, 0, 1, 0], [0, 0, -1, 0], [0, 0, 0, 1], [0, 0, 0, -1],
];

/** Nudges a rough box, less and less, until the pilots fit it best. */
function fitBox(light: Float32Array, mask: Uint8Array, image: Pixels, start: Box, grid: Grid): { box: Box; pilotScore: number } {
  const score = (box: Box) => readAt(light, mask, image.width, image.height, box, grid, true).pilotScore;
  let box = start;
  let best = score(box);
  for (let move = start.height / grid.rows / 4; move >= start.height / grid.rows / 32; move /= 2) {
    for (let rounds = 0; rounds < 6; rounds++) {
      const from = box;
      for (const [dx, dy, dw, dh] of NUDGES) {
        // A change of size keeps the middle where it is.
        const next = {
          x: from.x + (dx - dw / 2) * move,
          y: from.y + (dy - dh / 2) * move,
          width: from.width + dw * move,
          height: from.height + dh * move,
        };
        const nextScore = score(next);
        if (nextScore > best) {
          best = nextScore;
          box = next;
        }
      }
      if (box === from) break;
    }
  }
  return { box, pilotScore: best };
}
/** The paper's brightness minus its average nearby, clipped; ink is 0. */
function flatten(light: Float32Array, mask: Uint8Array, width: number, height: number): Float32Array {
  const radius = 12;
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  const counts = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let sum = 0;
    let count = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (mask[i]) {
        sum += light[i];
        count++;
      }
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + sum;
      counts[(y + 1) * stride + x + 1] = counts[y * stride + x + 1] + count;
    }
  }
  const out = new Float32Array(light.length);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const area = (table: Float64Array) =>
        table[y1 * stride + x1] - table[y0 * stride + x1] - table[y1 * stride + x0] + table[y0 * stride + x0];
      out[i] = clamp(light[i] - area(sums) / Math.max(1, area(counts)), -6, 6);
    }
  }
  return out;
}

/** Resizes into the top left `w` x `h` of a `size`-wide plane, averaging the pixels each one covers. */
function resample(source: Float32Array, width: number, height: number, out: Float32Array, w: number, h: number, size: number): void {
  // Along rows first, then down columns, weighting partly covered pixels.
  const across = new Float32Array(w * height);
  const shrink = (from: Float32Array, at: number, step: number, length: number, to: Float32Array, toAt: number, toStep: number, toLength: number) => {
    const ratio = length / toLength;
    for (let i = 0; i < toLength; i++) {
      const centre = (i + 0.5) * ratio - 0.5;
      const reach = Math.max(1, ratio);
      let sum = 0;
      let weight = 0;
      for (let j = Math.max(0, Math.ceil(centre - reach)); j <= Math.min(length - 1, Math.floor(centre + reach)); j++) {
        const k = 1 - Math.abs(j - centre) / reach;
        sum += from[at + j * step] * k;
        weight += k;
      }
      to[toAt + i * toStep] = weight > 0 ? sum / weight : 0;
    }
  };
  for (let y = 0; y < height; y++) shrink(source, y * width, 1, width, across, y * w, 1, w);
  for (let x = 0; x < w; x++) shrink(across, x, w, height, out, x, size, h);
}
