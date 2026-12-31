/**
 * Watches which of many elements (each with a key) are near the visible part
 * of a scrolling container. One observer serves them all and reports every
 * change of one frame together: with an observer each, a long document's
 * hundreds of first reports would each update the whole list.
 */
export function watchNearView(
  /** Finds the scrolling container from any of the elements. */
  rootSelector: string,
  rootMargin: string,
  /** Called with the keys near the view, a new set each time, only when they changed. */
  onChange: (near: ReadonlySet<string>) => void,
) {
  const keys = new Map<Element, string>();
  let near: ReadonlySet<string> = new Set();
  let observer: IntersectionObserver | null = null;

  function onEntries(entries: IntersectionObserverEntry[]) {
    const next = new Set(near);
    let changed = false;
    // In time order, so the last word on an element wins.
    for (const { target, isIntersecting } of entries) {
      const key = keys.get(target);
      if (key === undefined || next.has(key) === isIntersecting) continue;
      if (isIntersecting) next.add(key);
      else next.delete(key);
      changed = true;
    }
    if (!changed) return;
    near = next;
    onChange(near);
  }

  /** The action for each element. An element keeps the key it started with. */
  return function trackNearView(node: HTMLElement, key: string) {
    // The container can be rebuilt (the sidebar closed and reopened), but then so is every element.
    observer ??= new IntersectionObserver(onEntries, { root: node.closest(rootSelector), rootMargin });
    keys.set(node, key);
    observer.observe(node);
    return {
      destroy() {
        keys.delete(node);
        observer?.unobserve(node);
        if (keys.size === 0) {
          observer?.disconnect();
          observer = null;
        }
        if (!near.has(key)) return;
        const next = new Set(near);
        next.delete(key);
        near = next;
        onChange(near);
      },
    };
  };
}
