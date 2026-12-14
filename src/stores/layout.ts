import { writable } from 'svelte/store';
import { persistedWritable } from '../lib/utils/persist';

/** Whether the left page-thumbnail sidebar is visible in the editor. */
export const pageSidebarOpen = writable(true);

export const PAGE_SIDEBAR_MIN_WIDTH = 120;
export const PAGE_SIDEBAR_MAX_WIDTH = 480;
export const PAGE_SIDEBAR_DEFAULT_WIDTH = 176;

/** Width in CSS pixels of the left page-thumbnail sidebar, set by dragging its edge. */
export const pageSidebarWidth = persistedWritable('pageSidebarWidth', PAGE_SIDEBAR_DEFAULT_WIDTH);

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

/** Width in CSS pixels of each thumbnail in the page grid. */
export const pageGridSize = persistedWritable('pageGridSize', 180);
