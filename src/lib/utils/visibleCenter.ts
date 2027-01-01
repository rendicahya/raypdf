/**
 * The centre of the part of `page` that's in view, in pixels from the page's
 * top left corner, so what's added without pointing at a spot lands where the
 * user is looking. The page's own centre when none of it is in view.
 */
export function visibleCenter(page: Element): { x: number; y: number } {
  const rect = page.getBoundingClientRect();
  const view = page.closest('[data-pdf-scroll-container]')?.getBoundingClientRect();
  const left = Math.max(rect.left, view?.left ?? rect.left);
  const right = Math.min(rect.right, view?.right ?? rect.right);
  const top = Math.max(rect.top, view?.top ?? rect.top);
  const bottom = Math.min(rect.bottom, view?.bottom ?? rect.bottom);
  if (right <= left || bottom <= top) return { x: rect.width / 2, y: rect.height / 2 };
  return { x: (left + right) / 2 - rect.left, y: (top + bottom) / 2 - rect.top };
}