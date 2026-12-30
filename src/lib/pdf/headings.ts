import { loadedFont } from './fontInfo';
import { resolveDestination, type Destination } from './links';
import { getTotalRotation, type PdfDocument } from './loader';
import { documentBlocks, type PageLines } from './markdown';
import { groupLines, readTextPieces } from './textLayout';

// The document's headings, for the sidebar (HeadingList). The PDF's own
// bookmarks when it has any that lead somewhere; otherwise the headings found
// in its text, the same ones Save as Markdown writes (markdown.ts).

export interface Heading {
  /** The same for the same heading after a page edit, and unique in the list. */
  id: string;
  title: string;
  /** From 1. */
  level: number;
  /** 1-indexed, or null for a bookmark that only groups the ones under it. */
  page: number | null;
  /** Where on the page it is, in PDF points; null for the page's top. */
  point: Destination['point'];
  /** The bookmark is stored folded. */
  folded: boolean;
}

/** Page text already read, by page key (pageKeys.ts), so a page edit only reads the pages it changed. */
export type PageLinesCache = Map<string, PageLines>;

interface ReadOptions {
  pageKeys: string[];
  cache: PageLinesCache;
  signal: AbortSignal;
  onProgress?: (page: number, pages: number) => void;
}

// Kept per parsed document, so switching tabs or views back shows them at once.
const found = new WeakMap<PdfDocument, Heading[]>();

export async function readHeadings(pdfDoc: PdfDocument, options: ReadOptions): Promise<Heading[]> {
  const known = found.get(pdfDoc);
  if (known) return known;
  let headings = await bookmarks(pdfDoc);
  if (headings.length === 0) {
    options.signal.throwIfAborted();
    headings = await headingsInText(pdfDoc, options);
  }
  headings = withIds(headings);
  found.set(pdfDoc, headings);
  return headings;
}

function withIds(headings: Heading[]): Heading[] {
  const seen = new Map<string, number>();
  return headings.map((heading) => {
    const name = `${heading.level}|${heading.title}`;
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return { ...heading, id: `${name}|${count}` };
  });
}

type OutlineItem = Awaited<ReturnType<PdfDocument['getOutline']>>[number];

async function bookmarks(pdfDoc: PdfDocument): Promise<Heading[]> {
  let outline: OutlineItem[] | null = null;
  try {
    outline = await pdfDoc.getOutline();
  } catch {
    // Damaged bookmarks: the text is read instead.
  }

  // Bookmarks that lead nowhere (a deleted page, a web address) are left out,
  // unless there are others under them.
  async function flatten(items: OutlineItem[], level: number): Promise<Heading[]> {
    const lists = await Promise.all(
      items.map(async (item) => {
        const [place, under] = await Promise.all([
          item.dest ? resolveDestination(pdfDoc, item.dest) : null,
          flatten(item.items ?? [], level + 1),
        ]);
        if (!place && under.length === 0) return [];
        const heading: Heading = {
          id: '',
          title: item.title.replace(/\s+/g, ' ').trim() || 'Untitled',
          level,
          page: place?.page ?? null,
          point: place?.point ?? null,
          folded: (item.count ?? 0) < 0,
        };
        return [heading, ...under];
      }),
    );
    return lists.flat();
  }
  return outline ? flatten(outline, 1) : [];
}

async function headingsInText(pdfDoc: PdfDocument, options: ReadOptions): Promise<Heading[]> {
  const { pageKeys, cache, signal, onProgress } = options;
  const pages: PageLines[] = [];
  // Fonts already asked for: one that never loads is only waited for once.
  const fonts = new Set<string>();

  for (let n = 1; n <= pdfDoc.numPages; n++) {
    const key = pageKeys[n - 1];
    let lines = key ? cache.get(key) : undefined;
    if (!lines) {
      onProgress?.(n, pdfDoc.numPages);
      const page = await pdfDoc.getPage(n);
      const content = await page.getTextContent();
      // The fonts' names tell bold text. They come with a page's drawing, which
      // is slow to fetch, so only for a page with a font not seen before.
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim() || fonts.has(item.fontName)) continue;
        fonts.add(item.fontName);
        await loadedFont(page, item.fontName);
      }
      const viewport = page.getViewport({ scale: 1 });
      lines = { lines: groupLines(await readTextPieces(page, viewport, content)), height: viewport.height };
      signal.throwIfAborted();
      if (key) cache.set(key, lines);
    }
    pages.push(lines);
  }

  const present = new Set(pageKeys);
  for (const key of cache.keys()) if (!present.has(key)) cache.delete(key);

  const headings: Heading[] = [];
  for (const [i, blocks] of documentBlocks(pages).entries()) {
    if (!blocks.some((b) => b.kind === 'heading')) continue;
    const viewport = (await pdfDoc.getPage(i + 1)).getViewport({ scale: 1 });
    for (const block of blocks) {
      if (block.kind !== 'heading') continue;
      const [x, y] = viewport.convertToPdfPoint(block.x, block.y);
      headings.push({ id: '', title: block.text, level: block.level, page: i + 1, point: { x, y }, folded: false });
    }
  }
  signal.throwIfAborted();
  return headings;
}

/**
 * How far down its page each heading is, as a fraction of the page's height
 * as shown with the view turned by `rotation`. Turned sideways, a heading runs
 * up or down the page, so it counts as at the page's top.
 */
export function headingOffsets(pdfDoc: PdfDocument, headings: Heading[], rotation: number): Promise<number[]> {
  return Promise.all(
    headings.map(async ({ page: pageNumber, point }) => {
      if (pageNumber === null || !point || rotation % 180 !== 0) return 0;
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1, rotation: getTotalRotation(page, rotation) });
      const [, y] = viewport.convertToViewportPoint(point.x ?? page.view[0], point.y);
      return Math.min(1, Math.max(0, y / viewport.height));
    }),
  );
}
