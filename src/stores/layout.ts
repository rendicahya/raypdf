import { writable } from 'svelte/store';
import { persistedWritable } from '../lib/utils/persist';

/** Whether the left page-thumbnail sidebar is visible in the editor. */
export const pageSidebarOpen = writable(true);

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
