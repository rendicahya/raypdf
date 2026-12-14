import { get, writable } from 'svelte/store';
import { persistedWritable } from '../lib/utils/persist';
import { visualBounds, type ArrangeItem, type Bounds } from '../lib/utils/arrange';
import { boundsIntersect, snapBounds, type SnapGuide } from '../lib/utils/snap';
import { activeDocument } from './editor';
import { ITEM_KINDS, ITEM_LISTS, type ItemRef, type PageItem } from './editorTypes';

/**
 * The Select objects tool: a drag on the page draws a box, and every placed
 * item it touches becomes the group selection (`itemSelection`). Holding Alt
 * while dragging does the same with any tool. ItemSelection draws the box.
 */
export const objectSelectMode = writable(false);

/**
 * Whether Alt is held, so the pages show the crosshair of an Alt-drag
 * selection box. EditorView keeps it up to date with `trackAltKey`.
 */
export const altHeld = writable(false);

function syncAlt(e: KeyboardEvent | PointerEvent) {
  if (e.altKey !== get(altHeld)) altHeld.set(e.altKey);
}

function releaseAlt() {
  if (get(altHeld)) altHeld.set(false);
}

/** Follows the Alt key into `altHeld`; returns the cleanup. */
export function trackAltKey(): () => void {
  window.addEventListener('keydown', syncAlt, true);
  window.addEventListener('keyup', syncAlt, true);
  window.addEventListener('pointermove', syncAlt, true);
  window.addEventListener('blur', releaseAlt);
  return () => {
    window.removeEventListener('keydown', syncAlt, true);
    window.removeEventListener('keyup', syncAlt, true);
    window.removeEventListener('pointermove', syncAlt, true);
    window.removeEventListener('blur', releaseAlt);
    releaseAlt();
  };
}

/**
 * Whether a dragged item (or group) snaps to the other items on its page and
 * to the page's edges and centre, showing guide lines while it does.
 */
export const snapToObjects = persistedWritable<boolean>('snapToObjects', true);

/** How close, in screen pixels, an edge or centre has to come before it snaps. */
const SNAP_DISTANCE = 6;

/** The guides shown on one page while something dragged there sits snapped. */
export const snapGuides = writable<{ docId: string; page: number; guides: SnapGuide[] } | null>(null);

export function clearSnapGuides() {
  if (get(snapGuides)) snapGuides.set(null);
}

type PlacedItem = ArrangeItem & PageItem;

/** Every selectable item on a page of the active document. */
export function itemsOnPage(page: number): (ItemRef & { item: PlacedItem })[] {
  const doc = get(activeDocument);
  if (!doc) return [];
  return ITEM_KINDS.flatMap((kind) =>
    (doc[ITEM_LISTS[kind]] as PlacedItem[]).filter((i) => i.page === page).map((item) => ({ kind, id: item.id, item })),
  );
}

/** The items on `page` whose box as shown touches `area`, in canvas pixels. */
export function itemsInArea(page: number, area: Bounds): ItemRef[] {
  return itemsOnPage(page)
    .filter(({ item }) => boundsIntersect(visualBounds(item), area))
    .map(({ kind, id }) => ({ kind, id }));
}

/**
 * Where to shift items being dragged (their box as shown would be
 * `proposed`) so they line up with the rest of the page, and shows the
 * guides for it. Nothing moves while snapping is off.
 */
export function snapDrag(moving: ItemRef[], proposed: Bounds, pageSize: { width: number; height: number }) {
  const doc = get(activeDocument);
  const first = moving[0];
  const firstItem =
    doc && first ? (doc[ITEM_LISTS[first.kind]] as PlacedItem[]).find((i) => i.id === first.id) : undefined;
  if (!get(snapToObjects) || !doc || !firstItem) {
    clearSnapGuides();
    return { dx: 0, dy: 0 };
  }
  const page = firstItem.page;
  const others = itemsOnPage(page)
    .filter((o) => !moving.some((m) => m.kind === o.kind && m.id === o.id))
    .map(({ item }) => visualBounds(item));
  const pageBox: Bounds = { left: 0, top: 0, right: pageSize.width, bottom: pageSize.height };
  const { dx, dy, guides } = snapBounds(proposed, [...others, pageBox], SNAP_DISTANCE);
  snapGuides.set(guides.length > 0 ? { docId: doc.id, page, guides } : null);
  return { dx, dy };
}

/**
 * Snaps one item's new position (x, y) during a drag. `item` is its size
 * and turn, for its box as shown.
 */
export function snapItemPosition(
  ref: ItemRef,
  item: { x: number; y: number; width: number; height: number; angle?: number },
  pageSize: { width: number; height: number },
): { x: number; y: number } {
  const { dx, dy } = snapDrag([ref], visualBounds(item), pageSize);
  return { x: item.x + dx, y: item.y + dy };
}
