import { isPasswordError } from './basics';
import type { PdfDocument } from './loader';
import { arrangementOf } from './pageOrder';

interface Entry {
  file: File;
  /** The file actually parsed: `file` itself, or the original of a ReorderedFile. */
  source: File;
  /** The parse of `source`, which `release` frees. */
  parsed: Promise<PdfDocument>;
  /** What getCachedPdf hands out: `parsed`, or a reordered view of it. */
  promise: Promise<PdfDocument>;
}

const cache = new Map<string, Entry>();

/** Loads pdf.js on first use, so the front page is shown without waiting for it. */
async function loadPdf(file: File): Promise<PdfDocument> {
  const loader = await import('./loader');
  return loader.loadPdf(file);
}

// A replaced document may still be finishing a render (the viewer and the
// thumbnails switch over once the new one has loaded), so it's freed after a
// grace period rather than immediately.
const RELEASE_DELAY_MS = 10_000;

function release(promise: Promise<PdfDocument>, delay = 0): void {
  setTimeout(() => {
    promise.then((doc) => doc.destroy()).catch(() => {});
  }, delay);
}

/**
 * Shares one parsed pdf.js document between the main viewer and the page
 * thumbnail sidebar, keyed by our own document id (a File isn't a stable
 * cache key) so the same PDF isn't parsed twice just to render thumbnails.
 * A document's file can be swapped out (e.g. after reordering its pages, or
 * undoing that), so the entry is only reused while it's for the same File.
 * The previous parse is destroyed once replaced, so a large PDF edited many
 * times doesn't keep every old copy in memory. A ReorderedFile (pageOrder.ts)
 * isn't parsed: it's a reordered view of its original's parse, so a reorder
 * and its undo need no parse at all. Nor is the file written from one, which
 * is the same view.
 */
export function getCachedPdf(id: string, file: File): Promise<PdfDocument> {
  const entry = cache.get(id);
  if (entry && entry.file === file) return entry.promise;
  const arrangement = arrangementOf(file);
  const source = arrangement ? arrangement.base : file;
  const parsed = entry && entry.source === source ? entry.parsed : loadPdf(source);
  const promise = arrangement
    ? parsed.then((doc) => reorderedView(doc, arrangement.order, arrangement.turns))
    : parsed;
  cache.set(id, { file, source, parsed, promise });
  if (entry && entry.parsed !== parsed) release(entry.parsed, RELEASE_DELAY_MS);
  return promise;
}

/** Whether a document needs a password before it can be opened. */
export function isLockedPdf(id: string, file: File): Promise<boolean> {
  return getCachedPdf(id, file).then(
    () => false,
    (e) => isPasswordError(e),
  );
}

export function clearCachedPdf(id: string): void {
  const entry = cache.get(id);
  cache.delete(id);
  if (entry) release(entry.parsed, RELEASE_DELAY_MS);
}

/** Forwards everything to `target`, its methods bound to it (pdf.js uses private fields). */
function forward<T extends object>(target: T, overrides: Record<PropertyKey, unknown>): T {
  return new Proxy(target, {
    get(t, prop) {
      if (Object.prototype.hasOwnProperty.call(overrides, prop)) return overrides[prop];
      const value = Reflect.get(t, prop, t);
      return typeof value === 'function' ? value.bind(t) : value;
    },
  });
}

/**
 * `doc` rearranged (see ReorderedFile): page n is `doc`'s page order[n - 1],
 * turned a further turns[n - 1] degrees, and says it's page n.
 */
function reorderedView(doc: PdfDocument, order: readonly number[], turns: readonly number[]): PdfDocument {
  // Where each original page went first (a link to a deleted page goes nowhere).
  const viewIndex = new Map<number, number>();
  order.forEach((original, i) => {
    if (!viewIndex.has(original - 1)) viewIndex.set(original - 1, i);
  });
  const pages = new Map<number, Promise<unknown>>();
  type GetPage = PdfDocument['getPage'];
  type GetPageIndex = PdfDocument['getPageIndex'];
  type Page = Awaited<ReturnType<GetPage>>;
  const getPage = ((n: number) => {
    if (!Number.isInteger(n) || n < 1 || n > order.length) {
      return Promise.reject(new Error('Invalid page request.'));
    }
    let page = pages.get(n);
    if (!page) {
      page = doc.getPage(order[n - 1]).then((p) => {
        const overrides: Record<PropertyKey, unknown> = { pageNumber: n, _pageIndex: n - 1 };
        const turn = turns[n - 1] ?? 0;
        if (turn) {
          const rotate = (p.rotate + turn) % 360;
          overrides.rotate = rotate;
          // pdf.js defaults the viewport's rotation to its own `rotate`.
          type ViewportParams = NonNullable<Parameters<Page['getViewport']>[0]> & { scale: number };
          overrides.getViewport = (params: ViewportParams) => p.getViewport({ ...params, rotation: params.rotation ?? rotate });
        }
        return forward(p, overrides);
      });
      pages.set(n, page);
    }
    return page;
  }) as GetPage;
  const getPageIndex = ((ref: Parameters<GetPageIndex>[0]) =>
    doc.getPageIndex(ref).then((i) => {
      const at = viewIndex.get(i);
      if (at === undefined) throw new Error('That page was deleted.');
      return at;
    })) as GetPageIndex;
  return forward(doc, { getPage, getPageIndex, numPages: order.length });
}
