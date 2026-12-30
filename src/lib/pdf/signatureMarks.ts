import type { PdfDocument } from './loader';
import { distinctImages, imageCanvas, pageImages } from './embeddedImages';
import { readInvisible } from '../watermark/invisible';

/** An invisible watermark found in a document's signatures. */
export interface SignatureMark {
  /** The start of the id of the document the signature was made for (`documentTag`). */
  documentTag: string;
  signedAt: Date;
  /** The pages with such a signature, in order. */
  pages: number[];
}

/** Smaller pictures (in pixels) can't hold a mark. */
const MIN_SIDE = 24;
/** Larger ones (scans, mostly) are shrunk before they're read, to save time; a mark survives that. */
const MAX_PIXELS = 3_000_000;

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
      if (Math.min(image.pixelWidth, image.pixelHeight) < MIN_SIDE) continue;
      const pixels = await imageCanvas(page, image).then(readablePixels).catch(() => null);
      const payload = pixels && readInvisible(pixels).payload;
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

function readablePixels(canvas: HTMLCanvasElement): ImageData | null {
  const scale = Math.sqrt(MAX_PIXELS / (canvas.width * canvas.height));
  let source = canvas;
  if (scale < 1) {
    source = document.createElement('canvas');
    source.width = Math.round(canvas.width * scale);
    source.height = Math.round(canvas.height * scale);
    const ctx = source.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, source.width, source.height);
  }
  return source.getContext('2d')?.getImageData(0, 0, source.width, source.height) ?? null;
}
