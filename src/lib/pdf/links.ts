import { getTotalRotation, type PdfDocument } from './loader';

/**
 * The PDF's own links (Link annotations). pdf.js leaves them out of the
 * canvas render, so the editor lays a clickable box over each one: web and
 * mail links open in a new tab, links inside the document go to their spot.
 */

export interface PageLink {
  id: string;
  /** [x1, y1, x2, y2] in PDF points. */
  rect: number[];
  /** A web or mail address pdf.js judged safe to open, or null. */
  url: string | null;
  /** Where a link inside the document goes, or null. */
  target: Destination | null;
}

const LINK_ANNOTATION = 2;

/** pdf.js's annotation data, loosely typed there: only the fields used here. */
interface LinkData {
  id: string;
  annotationType: number;
  rect: number[];
  hidden?: boolean;
  url?: string;
  dest?: string | unknown[];
  action?: string;
}

const SAFE_PROTOCOLS = ['http:', 'https:', 'mailto:'];

function safeUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return SAFE_PROTOCOLS.includes(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}

export interface Destination {
  /** 1-indexed. */
  page: number;
  /** The spot on the page in PDF points; null for the page's top, a null `x` for its left edge. */
  point: { x: number | null; y: number } | null;
}

/** The spot an explicit destination ([page, { name: 'XYZ' }, left, top, zoom], …) names on its page. */
function destinationPoint(explicit: unknown[]): Destination['point'] {
  const number = (value: unknown) => (typeof value === 'number' ? value : null);
  let x: number | null = null;
  let y: number | null = null;
  switch ((explicit[1] as { name?: string } | undefined)?.name) {
    case 'XYZ':
      x = number(explicit[2]);
      y = number(explicit[3]);
      break;
    case 'FitH':
    case 'FitBH':
      y = number(explicit[2]);
      break;
    case 'FitR':
      x = number(explicit[2]);
      y = number(explicit[5]);
      break;
  }
  return y === null ? null : { x, y };
}

/** Where a destination inside the document (a link's or a bookmark's) leads, or null if it's broken. */
export async function resolveDestination(pdfDoc: PdfDocument, dest: string | unknown[]): Promise<Destination | null> {
  try {
    const explicit = typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
    const target = explicit?.[0];
    if (!explicit) return null;
    if (Number.isInteger(target)) return { page: (target as number) + 1, point: destinationPoint(explicit) };
    if (target && typeof target === 'object') {
      const index = await pdfDoc.getPageIndex(target as { num: number; gen: number });
      return { page: index + 1, point: destinationPoint(explicit) };
    }
  } catch {
    // A broken destination just goes nowhere.
  }
  return null;
}

/**
 * How far down its page a destination is, as a fraction of the page's height
 * as shown with the view turned by `rotation`. Turned sideways, a line of text
 * runs up or down the page, so everything counts as at the page's top.
 */
export async function destinationOffset(pdfDoc: PdfDocument, target: Destination, rotation: number): Promise<number> {
  if (!target.point || rotation % 180 !== 0) return 0;
  const page = await pdfDoc.getPage(target.page);
  const viewport = page.getViewport({ scale: 1, rotation: getTotalRotation(page, rotation) });
  const [, y] = viewport.convertToViewportPoint(target.point.x ?? page.view[0], target.point.y);
  return Math.min(1, Math.max(0, y / viewport.height));
}

function namedActionPage(action: string | undefined, current: number, count: number): number | null {
  switch (action) {
    case 'NextPage':
      return Math.min(current + 1, count);
    case 'PrevPage':
      return Math.max(current - 1, 1);
    case 'FirstPage':
      return 1;
    case 'LastPage':
      return count;
    default:
      return null;
  }
}

/** The links on one page (1-indexed) that lead somewhere. */
export async function getPageLinks(pdfDoc: PdfDocument, pageNumber: number): Promise<PageLink[]> {
  const page = await pdfDoc.getPage(pageNumber);
  const annotations = (await page.getAnnotations({ intent: 'display' })) as LinkData[];
  const links = await Promise.all(
    annotations
      .filter((a) => a.annotationType === LINK_ANNOTATION && !a.hidden)
      .map(async (a): Promise<PageLink | null> => {
        const url = safeUrl(a.url);
        if (url) return { id: a.id, rect: a.rect, url, target: null };
        const page = a.dest ? null : namedActionPage(a.action, pageNumber, pdfDoc.numPages);
        const target = a.dest ? await resolveDestination(pdfDoc, a.dest) : page ? { page, point: null } : null;
        return target ? { id: a.id, rect: a.rect, url: null, target } : null;
      }),
  );
  return links.filter((l): l is PageLink => l !== null);
}
