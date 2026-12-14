/** dataTransfer type carrying a saved signature's id while it's dragged from the signature panel onto a page. */
export const SIGNATURE_DRAG_TYPE = 'application/x-raypdf-signature';

/**
 * dataTransfer type carrying where the signature was grabbed, as "fx,fy"
 * fractions of its preview, so the drop puts that same point under the
 * pointer instead of the signature's centre.
 */
export const SIGNATURE_GRAB_TYPE = 'application/x-raypdf-signature-grab';

/** The grab point of a drag event on an element, as fractions of its box. */
export function grabFraction(e: DragEvent): string {
  const rect = (e.currentTarget as Element).getBoundingClientRect();
  const fx = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
  const fy = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
  return `${fx},${fy}`;
}

/** Reads `grabFraction`'s value back, falling back to the centre. */
export function parseGrabFraction(value: string | undefined): { fx: number; fy: number } {
  const [fx, fy] = (value ?? '').split(',').map(Number);
  const valid = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
  return valid(fx) && valid(fy) ? { fx, fy } : { fx: 0.5, fy: 0.5 };
}

/**
 * Fits an image's natural dimensions inside a max box while preserving
 * aspect ratio, so a placed signature is never stretched or squashed.
 */
export function fitWithinBox(
  naturalWidth: number,
  naturalHeight: number,
  maxSize = 180,
): { width: number; height: number } {
  if (!naturalWidth || !naturalHeight) {
    return { width: maxSize, height: maxSize / 2 };
  }

  const ratio = naturalWidth / naturalHeight;

  return ratio >= 1
    ? { width: maxSize, height: maxSize / ratio }
    : { width: maxSize * ratio, height: maxSize };
}
