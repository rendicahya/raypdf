/**
 * Moving, deleting, duplicating, and rotating pages without waiting for the
 * file to be rewritten. Such an edit gives the document a `ReorderedFile`: the
 * original file's bytes plus the new page list (which original page goes
 * where, left out if deleted, repeated if duplicated, and how far each is
 * turned). The viewer shows it at once through a rearranged view of the
 * original's pdf.js document (docCache.ts), and the new PDF is written in a
 * worker, either when the editor store gets to it (a few seconds after the
 * last such edit, `writePendingOrder`) or as soon as something reads the
 * file's bytes (export, another page edit), which then simply waits for it.
 * Nothing here needs pdf-lib, so the first edit doesn't load it.
 */

/**
 * A file whose page i + 1 is `base`'s page `order[i]` (1-indexed), turned
 * clockwise by `turns[i]` degrees (a multiple of 90) on top of its own rotation.
 */
export class ReorderedFile extends File {
  readonly base: File;
  readonly basePageCount: number;
  readonly order: readonly number[];
  readonly turns: readonly number[];
  #written: Promise<File> | null = null;
  // The written file, held weakly: the document holds it while it's current.
  // Undo history keeps only this light ReorderedFile, never a written copy of
  // every arrangement, and one brought back is written again when needed.
  #kept: WeakRef<File> | null = null;

  constructor(base: File, basePageCount: number, order: readonly number[], turns: readonly number[]) {
    super([base], base.name, { type: base.type || 'application/pdf', lastModified: base.lastModified });
    this.base = base;
    this.basePageCount = basePageCount;
    this.order = order;
    this.turns = turns;
  }

  /** The rearranged PDF, written once (a failed write is tried again next time). */
  write(): Promise<File> {
    const kept = this.#kept?.deref();
    if (kept) return Promise.resolve(kept);
    if (!this.#written) {
      this.#written = writeReordered(this.base, this.order, this.turns).then(
        (file) => {
          writtenFrom.set(file, this);
          this.#kept = new WeakRef(file);
          this.#written = null;
          return file;
        },
        (e) => {
          this.#written = null;
          throw e;
        },
      );
    }
    return this.#written;
  }

  // Everything that reads a PDF's bytes goes through arrayBuffer().
  arrayBuffer(): Promise<ArrayBuffer> {
    return this.write().then((file) => file.arrayBuffer());
  }

  text(): Promise<string> {
    return this.write().then((file) => file.text());
  }
}

// Each written file and the arrangement it was written from.
const writtenFrom = new WeakMap<File, ReorderedFile>();

/**
 * The arrangement `file` shows: itself if it's a ReorderedFile, the one it was
 * written from, or null. Through it a written file is still a view of the
 * original (docCache.ts parses nothing new) and further moves combine with it.
 */
export function arrangementOf(file: File): ReorderedFile | null {
  return file instanceof ReorderedFile ? file : (writtenFrom.get(file) ?? null);
}

/** `file`, or the light ReorderedFile it was written from: what undo history keeps. */
export function unwritten(file: File): File {
  return writtenFrom.get(file) ?? file;
}

const normalTurn = (angle: number) => ((angle % 360) + 360) % 360;

/**
 * `file` (with `pageCount` pages) rearranged, written later: page i + 1 is
 * `file`'s page `order[i]` (1-indexed; pages can be left out or repeated),
 * turned clockwise by a further `turns[i]` degrees (a multiple of 90; none if
 * left out).
 */
export function reorderLater(file: File, pageCount: number, order: readonly number[], turns: readonly number[] = []): File {
  const earlier = arrangementOf(file);
  const base = earlier ? earlier.base : file;
  const basePageCount = earlier ? earlier.basePageCount : pageCount;
  const combined = earlier ? order.map((p) => earlier.order[p - 1]) : [...order];
  const combinedTurns = order.map((p, i) => normalTurn((earlier?.turns[p - 1] ?? 0) + (turns[i] ?? 0)));
  // Back to every page in its place, unturned: the original file is exactly that.
  const unchanged =
    combined.length === basePageCount && combined.every((p, i) => p === i + 1) && combinedTurns.every((t) => t === 0);
  if (unchanged) return base;
  return new ReorderedFile(base, basePageCount, combined, combinedTurns);
}

/**
 * The page order after moving `pages` (1-indexed) together, in their current
 * order, to the slot before page `before` (pageCount + 1 for the end).
 */
export function orderAfterMove(pageCount: number, pages: number[], before: number): number[] {
  const moved = new Set(pages);
  const all = Array.from({ length: pageCount }, (_, i) => i + 1);
  const rest = all.filter((p) => !moved.has(p));
  const at = rest.filter((p) => p < before).length;
  return [...rest.slice(0, at), ...all.filter((p) => moved.has(p)), ...rest.slice(at)];
}

/** The page order after moving page `from` to position `to` (both 1-indexed). */
export function orderAfterMoveTo(pageCount: number, from: number, to: number): number[] {
  const order = Array.from({ length: pageCount }, (_, i) => i + 1);
  const [moved] = order.splice(from - 1, 1);
  order.splice(to - 1, 0, moved);
  return order;
}

let worker: Worker | null = null;
let workerBroken = false;
let nextRequest = 0;
const requests = new Map<number, { resolve: (bytes: ArrayBuffer) => void; reject: (e: Error) => void }>();

function reorderWorker(): Worker | null {
  if (worker || workerBroken) return worker;
  try {
    worker = new Worker(new URL('./reorderWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<{ id: number; bytes?: ArrayBuffer; error?: string }>) => {
    const { id, bytes, error } = event.data;
    const request = requests.get(id);
    requests.delete(id);
    if (bytes) request?.resolve(bytes);
    else request?.reject(new Error(error ?? 'The pages could not be reordered.'));
  };
  // The worker itself failed (it couldn't load, say): finish the waiting
  // writes on the page instead, and every later one too.
  worker.onerror = () => {
    workerBroken = true;
    worker?.terminate();
    worker = null;
    for (const request of requests.values()) request.reject(new Error('worker'));
    requests.clear();
  };
  return worker;
}

async function reorderedBytes(
  base: File,
  order: readonly number[],
  turns: readonly number[],
): Promise<ArrayBuffer | Uint8Array> {
  const target = reorderWorker();
  if (target) {
    const bytes = await base.arrayBuffer();
    try {
      return await new Promise<ArrayBuffer>((resolve, reject) => {
        const id = nextRequest++;
        requests.set(id, { resolve, reject });
        target.postMessage({ id, bytes, order: [...order], turns: [...turns] }, [bytes]);
      });
    } catch (e) {
      if (!workerBroken) throw e;
    }
  }
  const { reorderBytes } = await import('./reorderBytes');
  return reorderBytes(await base.arrayBuffer(), [...order], [...turns]);
}

async function writeReordered(base: File, order: readonly number[], turns: readonly number[]): Promise<File> {
  const bytes = await reorderedBytes(base, order, turns);
  return new File([bytes as BlobPart], base.name, { type: 'application/pdf', lastModified: base.lastModified });
}
