import { AbortException, TextLayer } from 'pdfjs-dist';
import type { PdfDocument } from './loader';
import { getTotalRotation } from './loader';

export interface TextLayerHandle {
  cancel: () => void;
}

// Same "claim" pattern as loader.ts's renderPageToCanvas, and for the same
// reason: this container can get a new render() requested (new page, new
// zoom, new rotation) before the previous one — which streams the page's
// text content asynchronously — has finished appending its <span>s. Without
// tracking which call is current, a slow, now-stale render could finish
// after a newer one and clobber it with the wrong page's (invisible, but
// very much selectable/copyable) text.
interface RenderClaim {
  layer?: TextLayer;
}
const pendingRenders = new WeakMap<HTMLDivElement, RenderClaim>();

// pdf.js fits each span to its text by measuring it on a canvas whose font it
// remembers. Measuring a font's height resets that canvas at a size of 30,
// without forgetting the font, so the next text that is exactly 30 pixels tall
// (20 pt at 100%, or 10 pt on a 2x screen) is measured in the canvas's default
// 10 px and stretched three times too wide. A scale a hair off never asks for
// exactly 30. It's only used for measuring: the spans are placed by
// `--scale-factor`.
const MEASURE_NUDGE = 1 + 1e-7;

function measuringViewport(page: PdfPage, scale: number, rotation: number) {
  return page.getViewport({ scale: scale * MEASURE_NUDGE, rotation });
}

/**
 * Renders pdf.js's built-in TextLayer — an invisible grid of positioned
 * <span> elements holding the page's real text — into `container`, stacked
 * on top of the already-rendered canvas. This is what lets users click-drag
 * to select and copy text, without RayPDF ever drawing the text itself.
 *
 * Uses the exact same scale + combined rotation as renderPageToCanvas so the
 * invisible spans line up with the glyphs painted on the canvas beneath
 * them. `--scale-factor` drives pdf.js's own span-positioning CSS (see
 * app.css's `.pdf-text-layer` rules).
 *
 * Returns null if superseded by a newer call before it could finish —
 * callers don't need to do anything in that case, since the newer call owns
 * the container from here on.
 */
export async function renderTextLayer(
  doc: PdfDocument,
  pageNumber: number,
  container: HTMLDivElement,
  scale: number,
  extraRotation = 0,
): Promise<TextLayerHandle | null> {
  pendingRenders.get(container)?.layer?.cancel();
  finished.delete(container);
  const myClaim: RenderClaim = {};
  pendingRenders.set(container, myClaim);

  const page = await doc.getPage(pageNumber);
  if (pendingRenders.get(container) !== myClaim) return null; // superseded while awaiting

  const rotation = getTotalRotation(page, extraRotation);
  const viewport = measuringViewport(page, scale, rotation);

  container.replaceChildren();
  container.style.setProperty('--scale-factor', String(scale));

  const layer = new TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
  myClaim.layer = layer;

  let current = false;
  try {
    await layer.render();
  } catch (e) {
    // A render cancelled by a newer one isn't a real failure — the newer
    // render owns the container and will finish building it.
    if (!(e instanceof AbortException)) throw e;
  } finally {
    current = pendingRenders.get(container) === myClaim;
    if (current) pendingRenders.delete(container);
  }

  if (!current) return null; // superseded while rendering
  layer.textDivs.forEach((span, index) => itemIndices.set(span, index));
  finished.set(container, { layer, page, rotation });
  return { cancel: () => layer.cancel() };
}

// The finished layer in each container, so a zoom can rescale its spans
// instead of building them again.
const finished = new WeakMap<HTMLDivElement, { layer: TextLayer; page: PdfPage; rotation: number }>();
type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;

/**
 * Shows a finished text layer at a new zoom at once: its spans are placed by
 * `--scale-factor`, so only that changes. With `refit`, each span's width is
 * also measured again at the new size (pdf.js's own update, a little slower).
 * False when the container holds no finished layer to rescale.
 */
export function rescaleTextLayer(container: HTMLDivElement, scale: number, refit = false): boolean {
  const built = finished.get(container);
  if (!built || pendingRenders.has(container)) return false;
  container.style.setProperty('--scale-factor', String(scale));
  if (refit) built.layer.update({ viewport: measuringViewport(built.page, scale, built.rotation) });
  return true;
}

// Each span's place among the page's text content items (those with a `str`,
// which is every item without marked content), so a selection can be traced
// back to the items it covers (lib/pdf/fontInfo.ts).
const itemIndices = new WeakMap<HTMLElement, number>();

/** Indices of the text content items whose spans `range` touches, in order. */
export function textItemIndices(container: HTMLElement, range: Range): number[] {
  const indices: number[] = [];
  for (const span of container.querySelectorAll('span')) {
    const index = itemIndices.get(span);
    if (index !== undefined && span.textContent && range.intersectsNode(span)) indices.push(index);
  }
  return indices;
}

/**
 * Cancels whatever renderTextLayer() call currently owns `container` (in
 * flight or already finished) and empties it. Used when leaving Select Text
 * mode or tearing down the viewer, where nothing will naturally supersede
 * the current render the way a fresh renderTextLayer() call does.
 */
export function cancelTextLayer(container: HTMLDivElement): void {
  pendingRenders.get(container)?.layer?.cancel();
  pendingRenders.delete(container);
  finished.delete(container);
  container.replaceChildren();
}
