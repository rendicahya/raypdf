// Snapping a moved item to the other items on the page and to the page
// itself: its left, centre, or right lines up with theirs (and its top,
// middle, or bottom), within a few pixels. Canvas pixels, compared by what's
// seen (`visualBounds`), like arrange.ts.

import type { Bounds } from './arrange';

/** A line drawn while an item sits snapped: vertical at x = `at`, or horizontal at y = `at`. */
export interface SnapGuide {
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

const xLines = (b: Bounds) => [b.left, (b.left + b.right) / 2, b.right];
const yLines = (b: Bounds) => [b.top, (b.top + b.bottom) / 2, b.bottom];

/** The smallest shift (within `threshold`) that puts one of `own` on one of `others`. */
function nearestShift(own: number[], others: number[], threshold: number): number | null {
  let best: number | null = null;
  for (const o of own)
    for (const t of others) {
      const d = t - o;
      if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
    }
  return best;
}

/**
 * How far to shift `moving` so it lines up with `targets` (other items and
 * the page), and the guides to draw once it has. Each axis snaps on its own.
 */
export function snapBounds(moving: Bounds, targets: Bounds[], threshold: number): SnapResult {
  const dx = nearestShift(xLines(moving), targets.flatMap(xLines), threshold) ?? 0;
  const dy = nearestShift(yLines(moving), targets.flatMap(yLines), threshold) ?? 0;
  const snapped: Bounds = {
    left: moving.left + dx,
    right: moving.right + dx,
    top: moving.top + dy,
    bottom: moving.bottom + dy,
  };
  const guides: SnapGuide[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  for (const x of xLines(snapped)) {
    const hits = targets.filter((t) => xLines(t).some((tx) => near(x, tx)));
    if (hits.length === 0) continue;
    guides.push({
      axis: 'x',
      at: x,
      from: Math.min(snapped.top, ...hits.map((t) => t.top)),
      to: Math.max(snapped.bottom, ...hits.map((t) => t.bottom)),
    });
  }
  for (const y of yLines(snapped)) {
    const hits = targets.filter((t) => yLines(t).some((ty) => near(y, ty)));
    if (hits.length === 0) continue;
    guides.push({
      axis: 'y',
      at: y,
      from: Math.min(snapped.left, ...hits.map((t) => t.left)),
      to: Math.max(snapped.right, ...hits.map((t) => t.right)),
    });
  }
  return { dx, dy, guides };
}

/** Whether two boxes overlap (touching counts), e.g. an item and a selection marquee. */
export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}
