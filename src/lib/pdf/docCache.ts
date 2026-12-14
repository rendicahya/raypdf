import { loadPdf, isPasswordError, type PdfDocument } from './loader';
import { ReorderedFile } from './pageOrder';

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
 * and its undo need no parse at all.
 */
export function getCachedPdf(id: string, file: File): Promise<PdfDocument> {
  const entry = cache.get(id);
  if (entry && entry.file === file) return entry.promise;
  const source = file instanceof ReorderedFile ? file.base : file;
  const parsed = entry && entry.source === source ? entry.parsed : loadPdf(source);
  const order = file instanceof ReorderedFile ? file.order : null;
  const promise = order ? parsed.then((doc) => reorderedView(doc, order)) : parsed;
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
 * `doc` with its pages in the order `order` (1-indexed page numbers of `doc`):
 * page n is `doc`'s page order[n - 1], and says it's page n.
 */
function reorderedView(doc: PdfDocument, order: readonly number[]): PdfDocument {
  const viewIndex = new Map(order.map((original, i) => [original - 1, i]));
  const pages = new Map<number, Promise<unknown>>();
  type GetPage = PdfDocument['getPage'];
  type GetPageIndex = PdfDocument['getPageIndex'];
  const getPage = ((n: number) => {
    let page = pages.get(n);
    if (!page) {
      page = doc
        .getPage(order[n - 1] ?? n)
        .then((p) => forward(p, { pageNumber: n, _pageIndex: n - 1 }));
      pages.set(n, page);
    }
    return page;
  }) as GetPage;
  const getPageIndex = ((ref: Parameters<GetPageIndex>[0]) =>
    doc.getPageIndex(ref).then((i) => viewIndex.get(i) ?? i)) as GetPageIndex;
  return forward(doc, { getPage, getPageIndex });
}
