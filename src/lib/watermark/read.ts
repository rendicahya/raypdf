import { readInvisible, type InvisiblePayload } from './invisible';

/** Smaller pictures (in pixels) can't hold a mark. */
export const MIN_MARKED_SIDE = 24;
/** Larger ones (scans, mostly) are shrunk before they're read, to save time; a mark survives that. */
const MAX_PIXELS = 3_000_000;

/**
 * The invisible watermark of a picture that is a whole signature, or null
 * without one. A picture with more around it, such as a screenshot of the
 * page, reads as having none.
 */
export function readMark(picture: HTMLCanvasElement | ImageBitmap): InvisiblePayload | null {
  if (Math.min(picture.width, picture.height) < MIN_MARKED_SIDE) return null;
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (picture.width * picture.height)));
  let canvas = picture instanceof HTMLCanvasElement && scale === 1 ? picture : null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
  }
  const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height);
  return pixels ? readInvisible(pixels).payload : null;
}

/** The same for an image file; null too if it can't be read as an image. */
export async function readFileMark(file: Blob): Promise<InvisiblePayload | null> {
  try {
    const bitmap = await createImageBitmap(file);
    try {
      return readMark(bitmap);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
