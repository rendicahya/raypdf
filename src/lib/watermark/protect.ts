import { documentTag, embedInvisible } from './invisible';
import { drawVisibleWatermark, signaturePng, type WatermarkOptions } from './visible';

/**
 * The signature image as it goes into a PDF: the visible watermark drawn on
 * it, and the invisible one, which says which document it was made for and
 * when, hidden in its background. A single flat PNG.
 */
export async function protectSignature(
  signature: Blob,
  visible: WatermarkOptions | undefined,
  mark: { documentId: string; signedAt: Date },
): Promise<Blob> {
  const canvas = await drawVisibleWatermark(signature, visible);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const marked = embedInvisible(image, { documentTag: documentTag(mark.documentId), signedAt: mark.signedAt });
  image.data.set(marked.data);
  ctx.putImageData(image, 0, 0);
  return signaturePng(canvas);
}
