import { get, readable, writable, type Readable } from 'svelte/store';
import { persistedWritable } from '../lib/utils/persist';

/** Whether a media query matches, kept up to date. */
function mediaQuery(query: string): Readable<boolean> {
  const media = window.matchMedia(query);
  return readable(media.matches, (set) => {
    const update = () => set(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  });
}

/** A phone, or a tablet held upright: the page sidebar lies over the pages and starts closed. */
export const narrowScreen = mediaQuery('(max-width: 899px)');
/** On those held upright, the tool options are a sheet under the pages instead of a panel beside them. */
export const sheetPanel = mediaQuery('(max-width: 899px) and (orientation: portrait)');
/** A phone held upright (Tailwind's `max-sm`). */
export const phoneScreen = mediaQuery('(max-width: 639px)');

/** A phone on its side: with a panel open, there's no height left for the bottom toolbar. */
export const shortScreen = mediaQuery('(max-height: 480px)');

/** Whether there's no pointer that can hover, as on a touch screen (Tailwind's `touch` variant). */
export const touchScreen = mediaQuery('(hover: none)');
export const isTouch = () => get(touchScreen);

/** Whether the left page-thumbnail sidebar is visible in the editor. */
export const pageSidebarOpen = writable(true);

// Closed on becoming narrow, and back to how it was on becoming wide again.
let openWhenWide = true;
let wasNarrow = false;
narrowScreen.subscribe((narrow) => {
  if (narrow === wasNarrow) return;
  wasNarrow = narrow;
  if (narrow) {
    openWhenWide = get(pageSidebarOpen);
    pageSidebarOpen.set(false);
  } else pageSidebarOpen.set(openWhenWide);
});

/** Closes the sidebar where it covers the pages, after something in it was picked. */
export function closePageDrawer() {
  if (get(narrowScreen)) pageSidebarOpen.set(false);
}

export const PAGE_SIDEBAR_MIN_WIDTH = 120;
export const PAGE_SIDEBAR_MAX_WIDTH = 480;
export const PAGE_SIDEBAR_DEFAULT_WIDTH = 176;

/** Width in CSS pixels of the left page-thumbnail sidebar, set by dragging its edge. */
export const pageSidebarWidth = persistedWritable('pageSidebarWidth', PAGE_SIDEBAR_DEFAULT_WIDTH);

/** What the left sidebar lists: the pages as thumbnails, or the document's headings (HeadingList). */
export const pageSidebarView = persistedWritable<'thumbnails' | 'headings'>('pageSidebarView', 'thumbnails');

export function togglePageSidebar() {
  pageSidebarOpen.update((open) => !open);
}

/**
 * Page grid view: every page of the document as a thumbnail, filling the
 * editor in place of the page column, for reordering and other page edits.
 */
export const pageGridOpen = writable(false);

export const PAGE_GRID_MIN_SIZE = 100;
export const PAGE_GRID_MAX_SIZE = 360;

export const PAGE_GRID_DEFAULT_SIZE = 180;
export const PAGE_GRID_STEP = 20;

/** Width in CSS pixels of each thumbnail in the page grid. */
export const pageGridSize = persistedWritable('pageGridSize', PAGE_GRID_DEFAULT_SIZE);

/** Makes the page grid's thumbnails a step bigger (1) or smaller (-1), within bounds. */
export function stepPageGridSize(direction: 1 | -1) {
  pageGridSize.update((size) => {
    const snapped = Math.round(size / PAGE_GRID_STEP) * PAGE_GRID_STEP;
    return Math.min(PAGE_GRID_MAX_SIZE, Math.max(PAGE_GRID_MIN_SIZE, snapped + direction * PAGE_GRID_STEP));
  });
}
