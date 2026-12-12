// The order things placed on a page are drawn in, bottom to top, shared by
// the editor (CSS z-index), screenshots, and export. Each item's optional `z`
// sets its place; items without one (never restacked) sit above those with
// one, in the old fixed order: images, shapes, signatures, text, each in list
// order. Restacking gives every item on the page a `z`, its index.
import type { ItemKind, ItemRef } from '../../stores/editorTypes';
import { visualBounds, type ArrangeItem } from './arrange';

export type StackMove = 'front' | 'forward' | 'backward' | 'back';

/** Bottom to top, when no item has a `z`. */
export const STACK_KINDS: readonly ItemKind[] = ['image', 'shape', 'signature', 'text'];

type Stackable = { z?: number };
export type StackLists<M extends Record<ItemKind, Stackable>> = { [K in ItemKind]: readonly M[K][] };
export type StackEntry<M extends Record<ItemKind, Stackable>> = { [K in ItemKind]: { kind: K; item: M[K] } }[ItemKind];

/** Every item of the lists, bottom to top. */
export function stackOrder<M extends Record<ItemKind, Stackable>>(lists: StackLists<M>): StackEntry<M>[] {
  const entries = STACK_KINDS.flatMap((kind) =>
    lists[kind].map((item) => ({ kind, item }) as StackEntry<M>),
  );
  const zOf = (e: StackEntry<M>) => e.item.z ?? Infinity;
  // Stable, so equal `z`s keep kind and list order.
  return entries.sort((a, b) => {
    const za = zOf(a);
    const zb = zOf(b);
    return za === zb ? 0 : za < zb ? -1 : 1;
  });
}

type Placed = ArrangeItem & { id: string };

function overlaps(a: Placed, b: Placed): boolean {
  const p = visualBounds(a);
  const q = visualBounds(b);
  return p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
}

const isIn = (refs: readonly ItemRef[]) => (e: ItemRef) => refs.some((r) => r.kind === e.kind && r.id === e.id);

/**
 * The page's order (bottom to top) after moving `refs`. Front and back take
 * them past everything, keeping their own order. Forward and backward take
 * each one past the nearest item it overlaps (or, overlapping none, one
 * step), so the change always shows when there's something to show it on.
 */
export function restack<E extends ItemRef & { item: Placed }>(order: readonly E[], refs: readonly ItemRef[], move: StackMove): E[] {
  const picked = isIn(refs);
  const moving = order.filter(picked);
  const rest = order.filter((e) => !picked(e));
  if (move === 'front') return [...rest, ...moving];
  if (move === 'back') return [...moving, ...rest];

  const next = [...order];
  const up = move === 'forward';
  // The one nearest the way they go moves first, so they don't pass each other.
  for (const entry of up ? [...moving].reverse() : moving) {
    const from = next.indexOf(entry);
    let to = -1;
    for (let i = from + (up ? 1 : -1); i >= 0 && i < next.length; i += up ? 1 : -1) {
      if (picked(next[i])) break;
      if (to === -1) to = i;
      if (overlaps(entry.item, next[i].item)) {
        to = i;
        break;
      }
    }
    if (to === -1) continue;
    next.splice(from, 1);
    next.splice(to, 0, entry);
  }
  return next;
}

/** Whether `refs` can go up (front, forward) or down (back, backward). */
export function canRestack(order: readonly ItemRef[], refs: readonly ItemRef[]): { up: boolean; down: boolean } {
  const picked = isIn(refs);
  const flags = order.map(picked);
  const count = flags.filter(Boolean).length;
  if (count === 0) return { up: false, down: false };
  // Already all at the top (or bottom) in one block.
  const top = flags.slice(order.length - count).every(Boolean);
  const bottom = flags.slice(0, count).every(Boolean);
  return { up: !top, down: !bottom };
}
