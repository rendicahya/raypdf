/**
 * Reordering pages without waiting for the file to be rewritten. A reorder
 * gives the document a `ReorderedFile`: the original file's bytes plus the new
 * page order. The viewer shows it at once through a reordered view of the
 * original's pdf.js document (docCache.ts), and the reordered PDF is written
 * in a worker, either when the editor store gets to it (a few seconds after
 * the last reorder, `writePendingOrder`) or as soon as something reads the
 * file's bytes (export, another page edit), which then simply waits for it.
 * Nothing here needs pdf-lib, so the first reorder doesn't load it.
 */

/** A file whose pages are `base`'s in the order `order` (1-indexed original page numbers). */
export class ReorderedFile extends File {
  readonly base: File;
  readonly order: readonly number[];
  #written: Promise<File> | null = null;

  constructor(base: File, order: readonly number[]) {
    super([base], base.name, { type: base.type || 'application/pdf', lastModified: base.lastModified });
    this.base = base;
    this.order = order;
  }

  /** The reordered PDF, written once (a failed write is tried again next time). */
  write(): Promise<File> {
    if (!this.#written) {
      this.#written = writeReordered(this.base, this.order).catch((e) => {
        this.#written = null;
        throw e;
      });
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

/** `file` with its pages in the order `order` (1-indexed page numbers of `file`), written later. */
export function reorderLater(file: File, order: readonly number[]): File {
  const base = file instanceof ReorderedFile ? file.base : file;
  const combined = file instanceof ReorderedFile ? order.map((p) => file.order[p - 1]) : [...order];
  // Back in the original order: the original file is exactly that.
  if (combined.every((p, i) => p === i + 1)) return base;
  return new ReorderedFile(base, combined);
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

async function reorderedBytes(base: File, order: readonly number[]): Promise<ArrayBuffer | Uint8Array> {
  const target = reorderWorker();
  if (target) {
    const bytes = await base.arrayBuffer();
    try {
      return await new Promise<ArrayBuffer>((resolve, reject) => {
        const id = nextRequest++;
        requests.set(id, { resolve, reject });
        target.postMessage({ id, bytes, order: [...order] }, [bytes]);
      });
    } catch (e) {
      if (!workerBroken) throw e;
    }
  }
  const { reorderBytes } = await import('./reorderBytes');
  return reorderBytes(await base.arrayBuffer(), [...order]);
}

async function writeReordered(base: File, order: readonly number[]): Promise<File> {
  const bytes = await reorderedBytes(base, order);
  return new File([bytes as BlobPart], base.name, { type: 'application/pdf', lastModified: base.lastModified });
}
