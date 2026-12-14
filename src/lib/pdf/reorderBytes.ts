import { PDFDocument } from '@cantoo/pdf-lib';

/**
 * Writes the pages of a PDF in a new order: `order[i]` is the original number
 * (1-indexed) of the page that ends up at position i + 1, and every page
 * appears once. Only pdf-lib, so it can run in the reorder worker
 * (`reorderWorker.ts`) as well as on the page.
 */
export async function reorderBytes(bytes: ArrayBuffer | Uint8Array, order: number[]): Promise<Uint8Array> {
  // As loadEditablePdf does: the empty password opens permission-only encryption.
  const pdfDoc = await PDFDocument.load(bytes, { updateMetadata: false, password: '' });
  const pages = pdfDoc.getPages();
  if (order.length !== pages.length) throw new Error('The new page order is missing pages.');
  for (let i = pages.length - 1; i >= 0; i--) pdfDoc.removePage(i);
  // removePage also deletes the page objects themselves: put them back so they can be re-inserted.
  for (const page of pages) pdfDoc.context.assign(page.ref, page.node);
  order.forEach((original, i) => pdfDoc.insertPage(i, pages[original - 1]));
  return pdfDoc.save();
}
