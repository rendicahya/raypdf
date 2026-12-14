import { derived, writable } from 'svelte/store';

/** Page edits (reorder, rotate, delete, …) still rewriting the file. */
const pending = writable(0);

/** True while a page edit is being applied; PageEditStatus shows it. */
export const pageEditPending = derived(pending, (n) => n > 0);

/** Counts `work` as a page edit in progress until it settles. */
export async function trackPageEdit<T>(work: () => Promise<T>): Promise<T> {
  pending.update((n) => n + 1);
  try {
    return await work();
  } finally {
    pending.update((n) => n - 1);
  }
}
