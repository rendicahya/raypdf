import type { PdfDocument } from './loader';
import { distinctImages, imageCanvas, pageImages } from './embeddedImages';
import { MIN_MARKED_SIDE, readMark } from '../watermark/read';

/** An invisible watermark found in a document's signatures. */
export interface SignatureMark {
  /** The start of the id of the document the signature was made for (`documentTag`). */
  documentTag: string;
  signedAt: Date;
  /** The pages with such a signature, in order. */
  pages: number[];
}

/**
 * Reads the invisible watermark (lib/watermark/invisible.ts) of every picture
 * on the pages. Signatures without one, such as those from before RayPDF had
 * it, can't be told from other pictures, so they aren't reported.
 */
export async function findSignatureMarks(
  pdfDoc: PdfDocument,
  onProgress?: (page: number, total: number) => void,
): Promise<SignatureMark[]> {
  const marks = new Map<string, SignatureMark>();
  for (let n = 1; n <= pdfDoc.numPages; n++) {
    onProgress?.(n, pdfDoc.numPages);
    const page = await pdfDoc.getPage(n);
    for (const image of distinctImages(await pageImages(page, page.rotate))) {
      if (Math.min(image.pixelWidth, image.pixelHeight) < MIN_MARKED_SIDE) continue;
      const payload = await imageCanvas(page, image).then(readMark).catch(() => null);
      if (!payload) continue;
      const key = `${payload.documentTag} ${payload.signedAt.getTime()}`;
      const mark = marks.get(key);
      if (!mark) marks.set(key, { ...payload, pages: [n] });
      else if (!mark.pages.includes(n)) mark.pages.push(n);
    }
    page.cleanup();
  }
  return [...marks.values()];
}
