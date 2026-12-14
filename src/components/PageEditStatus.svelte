<script lang="ts">
  import { fade } from 'svelte/transition';
  import { pageEditPending } from '../stores/pageEdits';
  import { ocrStatus } from '../stores/ocr';
  import { search } from '../stores/search';

  // Shown while a page edit (reorder, rotate, delete, …) rewrites the file,
  // after a short wait so quick edits don't flash it. OcrStatus already
  // covers the edit that writes recognized text.
  const SHOW_AFTER_MS = 150;

  let shown = $state(false);
  $effect(() => {
    if (!$pageEditPending) {
      shown = false;
      return;
    }
    const timer = setTimeout(() => (shown = true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  });
</script>

{#if shown && $ocrStatus.state === 'idle'}
  <div
    role="status"
    transition:fade={{ duration: 120 }}
    class="pointer-events-none absolute left-1/2 {$search.open ? 'top-16' : 'top-3'} z-40 flex -translate-x-1/2 items-center gap-2 rounded-full
      border border-neutral-200 bg-white/95 px-3.5 py-1.5 text-sm text-neutral-700 shadow-lg backdrop-blur
      dark:border-neutral-800 dark:bg-neutral-900/95 dark:text-neutral-200"
  >
    <svg viewBox="0 0 24 24" fill="none" class="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" class="opacity-25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
    </svg>
    Updating pages…
  </div>
{/if}
