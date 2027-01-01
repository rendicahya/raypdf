import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getTotalRotation, isPasswordError } from './basics';

export { getTotalRotation, isPasswordError };

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfDocument = pdfjsLib.PDFDocumentProxy;

/**
 * Loads a PDF entirely in-memory. The file bytes never leave the browser —
 * pdf.js parses the array buffer locally.
 */
export async function loadPdf(file: File, password?: string): Promise<PdfDocument> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer, password });
  return loadingTask.promise;
}

/** Whether a password error means the password given was wrong, rather than missing. */
export function isWrongPasswordError(e: unknown): boolean {
  return isPasswordError(e) && (e as { code?: number }).code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD;
}

// Tracks the in-flight render "claim" per canvas so a newer render can cancel
// a stale one. pdf.js does not do this on its own — two overlapping render()
// calls on the same canvas race to set canvas.width/height and draw, which
// tears the frame (visible as a corrupted/mirrored page) instead of queuing.
// This can happen whenever something re-triggers a render effect before the
// previous render finished — e.g. "Apply to All Documents" firing several
// rapid store updates, or two `$effect` runs settling in quick succession
// right after a canvas is first mounted.
//
// The claim is staked *before* the first await (doc.getPage is async), not
// after: two calls that start close enough together can otherwise both find
// nothing to cancel yet and both proceed to page.render() on the same
// canvas, which pdf.js rejects outright ("Cannot use the same canvas during
// multiple render() operations"). Restaking the claim synchronously means
// the loser reliably notices, on resuming from its own await, that a newer
// claim has taken over, and bails before ever calling render().
interface RenderClaim {
  task?: ReturnType<PdfPage['render']>;
}
const pendingRenders = new WeakMap<HTMLCanvasElement, RenderClaim>();

type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;

// Past twice the resolution the eye gains little for the memory, and phones
// refuse a canvas of more than about 16.7 million pixels.
const MAX_SHARP_RATIO = 2;
const MAX_CANVAS_PIXELS = 16_000_000;

/** How many canvas pixels to draw per CSS pixel for a page of this size on this screen; 1 on an ordinary one. */
function sharpRatio({ width, height }: { width: number; height: number }): number {
  const most = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
  return Math.max(1, Math.min(window.devicePixelRatio || 1, MAX_SHARP_RATIO, most));
}

/**
 * Draws a page onto `canvas`, sized to the page at `scale`. Resolves to that
 * size once it's drawn, null if a newer render on the same canvas took over.
 *
 * With `buffered`, the page is drawn on a canvas of its own and copied over in
 * one step at the end, so the old drawing stays on screen meanwhile (a zoom
 * shows it stretched until the sharp one is ready) instead of a blank canvas.
 *
 * With `sharp`, it's drawn at the screen's own resolution (`sharpRatio`) and
 * the canvas is given its size on the page in CSS.
 */
export async function renderPageToCanvas(
  doc: PdfDocument,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  scale = 1.5,
  extraRotation = 0,
  { buffered = false, sharp = false }: { buffered?: boolean; sharp?: boolean } = {},
): Promise<{ width: number; height: number } | null> {
  pendingRenders.get(canvas)?.task?.cancel();
  const myClaim: RenderClaim = {};
  pendingRenders.set(canvas, myClaim);

  const page = await doc.getPage(pageNumber);
  if (pendingRenders.get(canvas) !== myClaim) return null; // superseded while awaiting

  const rotation = getTotalRotation(page, extraRotation);
  const shown = page.getViewport({ scale, rotation });
  const size = { width: Math.floor(shown.width), height: Math.floor(shown.height) };
  const ratio = sharp ? sharpRatio(size) : 1;
  const viewport = ratio === 1 ? shown : page.getViewport({ scale: scale * ratio, rotation });
  const fitToPage = () => {
    if (!sharp) return;
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
  };
  const target = buffered ? document.createElement('canvas') : canvas;
  const context = target.getContext('2d');
  if (!context) throw new Error('Canvas 2D context unavailable');

  target.width = viewport.width;
  target.height = viewport.height;
  if (!buffered) fitToPage();

  const renderTask = page.render({ canvas: target, canvasContext: context, viewport });
  myClaim.task = renderTask;
  try {
    await renderTask.promise;
  } catch (e) {
    // A render cancelled by a newer one isn't a real failure — the newer
    // render will finish and draw the correct frame.
    if (!(e instanceof Error) || e.name !== 'RenderingCancelledException') throw e;
    return null;
  } finally {
    if (pendingRenders.get(canvas) === myClaim) pendingRenders.delete(canvas);
  }
  if (buffered) {
    // Resizing clears the canvas; drawing right after, in the same task, means no blank frame.
    canvas.width = target.width;
    canvas.height = target.height;
    fitToPage();
    canvas.getContext('2d')?.drawImage(target, 0, 0);
    target.width = 0; // frees its memory now rather than at garbage collection
  }
  return size;
}
