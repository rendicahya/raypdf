import { writable } from 'svelte/store';

/** A spot in the document: a page (1-indexed) and how far down it, as a fraction of its height as shown. */
export interface PagePlace {
  page: number;
  y: number;
}

/** A spot the page column (PDFPages) should scroll to; it clears this once it has. */
export const placeRequest = writable<PagePlace | null>(null);

export function scrollToPlace(place: PagePlace) {
  placeRequest.set({ page: place.page, y: place.y });
}
