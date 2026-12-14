/**
 * A key for each page of a file that stays with the page's look across page
 * edits: a page moved by a reorder (or brought back by undo) keeps its key,
 * so the sidebar can move its thumbnail instead of drawing it again. Pages
 * that are new or whose look changed (rotated, cropped) get fresh keys.
 * Keys are unique within a file.
 */
const keysByFile = new WeakMap<File, string[]>();

/** The keys of `file`'s pages, made up the first time a file is seen. */
export function pageKeysOf(file: File, pageCount: number): string[] {
  let keys = keysByFile.get(file);
  if (!keys || keys.length !== pageCount) {
    keys = Array.from({ length: pageCount }, () => crypto.randomUUID());
    keysByFile.set(file, keys);
  }
  return keys;
}

/** Gives `next`, the same pages as `previous` in the same order, `previous`'s keys. */
export function keepPageKeys(previous: File, next: File, pageCount: number): void {
  keysByFile.set(next, pageKeysOf(previous, pageCount));
}

/**
 * Gives `next` (the result of a page edit of `previous`) the keys of the pages
 * it kept: `mapPage` says where each old page went (1-indexed, null if removed),
 * and `changed` lists old pages whose look changed.
 */
export function carryPageKeys(
  previous: File,
  previousCount: number,
  next: File,
  nextCount: number,
  mapPage: (page: number) => number | null,
  changed: Iterable<number> = [],
): void {
  const old = pageKeysOf(previous, previousCount);
  const skip = new Set(changed);
  const keys: (string | undefined)[] = new Array(nextCount);
  old.forEach((key, i) => {
    const page = mapPage(i + 1);
    if (page === null || skip.has(i + 1) || page < 1 || page > nextCount || keys[page - 1]) return;
    keys[page - 1] = key;
  });
  keysByFile.set(
    next,
    Array.from(keys, (key) => key ?? crypto.randomUUID()),
  );
}
