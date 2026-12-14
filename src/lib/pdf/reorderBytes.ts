import { PDFDocument, degrees, type PDFPage } from '@cantoo/pdf-lib';

/**
 * Writes a PDF with its pages rearranged: `order[i]` is the original number
 * (1-indexed) of the page that ends up at position i + 1 (pages left out are
 * deleted, pages repeated are copied), turned clockwise by a further
 * `turns[i]` degrees. Only pdf-lib, so it can run in the reorder worker
 * (`reorderWorker.ts`) as well as on the page.
 */
export async function reorderBytes(
  bytes: ArrayBuffer | Uint8Array,
  order: number[],
  turns: number[] = [],
): Promise<Uint8Array> {
  // As loadEditablePdf does: the empty password opens permission-only encryption.
  const load = () => PDFDocument.load(bytes, { updateMetadata: false, password: '' });
  const pdfDoc = await load();
  const pages = pdfDoc.getPages();
  if (order.length === 0) throw new Error('A PDF needs at least one page.');
  if (order.some((p) => !Number.isInteger(p) || p < 1 || p > pages.length)) {
    throw new Error('The new page order names pages the file doesn\'t have.');
  }

  // A page that appears again is a copy, taken from a second parse of the
  // same bytes (copyPages expects a separate source document). Copied before
  // anything is removed, while the source is still whole.
  const used = new Set<number>();
  const repeats: number[] = [];
  for (const p of order) {
    if (used.has(p)) repeats.push(p);
    used.add(p);
  }
  const copies =
    repeats.length > 0 ? await pdfDoc.copyPages(await load(), repeats.map((p) => p - 1)) : [];

  for (let i = pages.length - 1; i >= 0; i--) pdfDoc.removePage(i);
  // removePage also deletes the page objects themselves: put back the ones
  // that stay, so they can be re-inserted.
  for (const p of used) pdfDoc.context.assign(pages[p - 1].ref, pages[p - 1].node);

  const placed = new Set<number>();
  let nextCopy = 0;
  order.forEach((original, i) => {
    let page: PDFPage;
    if (placed.has(original)) page = copies[nextCopy++];
    else {
      page = pages[original - 1];
      placed.add(original);
    }
    pdfDoc.insertPage(i, page);
    const turn = turns[i] ?? 0;
    if (turn % 360 !== 0) {
      const angle = (((page.getRotation().angle + turn) % 360) + 360) % 360;
      page.setRotation(degrees(angle));
    }
  });
  return pdfDoc.save();
}
