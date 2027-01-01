<script lang="ts">
  import ThemeToggle from './ThemeToggle.svelte';
  import FullscreenToggle from './FullscreenToggle.svelte';
  import DocumentTabs from './DocumentTabs.svelte';
  import ExportButton from './ExportButton.svelte';
  import DriveButton from './DriveButton.svelte';
  import { openSearch } from '../stores/search';
  import { addDocumentFiles, addDocumentsMessage, showAddDocumentsMessage } from '../stores/addDocuments';
  import { DOCUMENT_ACCEPT } from '../lib/pdf/importFiles';
  import { pageGridOpen } from '../stores/layout';
  import { tooltip } from '../lib/utils/tooltip';

  const findShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl+F';

  let addInput: HTMLInputElement | undefined = $state();

  async function onAddDocument(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    await addDocumentFiles(files);
  }
</script>

<!-- z-[70]: the Save menu drops down from here and has to sit above the page's
     own overlays (e.g. the screenshot tool's z-[60] cover). -->
<header class="sticky top-0 z-[70] flex flex-col border-b border-neutral-200 bg-white/90
  backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/90">
  <!-- On a phone the tabs get a row of their own under the buttons. -->
  <div class="flex items-end gap-4 px-4 pb-0 pt-2 max-sm:flex-wrap max-sm:gap-x-2 max-sm:gap-y-0 max-sm:px-3">
    <span class="shrink-0 pb-2 text-lg font-bold tracking-tight">RayPDF</span>

    <div class="flex min-w-0 flex-1 items-end gap-1 self-stretch overflow-x-auto max-sm:order-last max-sm:basis-full">
      <DocumentTabs />

      <button
        type="button"
        class="sticky right-0 z-10 flex shrink-0 items-center justify-center rounded-t-lg border
          border-b-0 border-neutral-200 bg-white px-3 py-1.5 text-neutral-500 transition-colors hover:bg-neutral-100
          hover:text-neutral-800 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-400 dark:hover:bg-neutral-800
          dark:hover:text-neutral-100"
        aria-label="Add document"
        title="Add another PDF or Markdown file"
        onclick={() => addInput?.click()}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <input bind:this={addInput} type="file" accept={DOCUMENT_ACCEPT} multiple class="hidden" onchange={onAddDocument} />
      <DriveButton variant="icon" onFiles={addDocumentFiles} onError={showAddDocumentsMessage} />
    </div>

    <div class="ml-auto flex shrink-0 items-center gap-1 pb-2">
      <button
        type="button"
        aria-label="Page grid"
        aria-pressed={$pageGridOpen}
        use:tooltip={$pageGridOpen ? 'Back to the pages (Esc)' : 'Page grid: see every page to reorder them'}
        class="flex h-7 w-7 items-center justify-center rounded-lg transition-colors {$pageGridOpen
          ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
          : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'}"
        onclick={() => pageGridOpen.update((open) => !open)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
          <rect x="4" y="4" width="7" height="7" rx="1" /><rect x="13" y="4" width="7" height="7" rx="1" />
          <rect x="4" y="13" width="7" height="7" rx="1" /><rect x="13" y="13" width="7" height="7" rx="1" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Find in document"
        title="Find in document ({findShortcut})"
        class="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-500 transition-colors
          hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800
          dark:hover:text-neutral-100"
        onclick={openSearch}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z M21 21l-4.3-4.3" />
        </svg>
      </button>
      <div class="max-sm:hidden"><FullscreenToggle /></div>
      <ThemeToggle />
      <div class="ml-2 max-sm:ml-1">
        <ExportButton />
      </div>
    </div>
  </div>

  {#if $addDocumentsMessage}
    <p class="border-t border-neutral-200 px-4 py-1 text-xs text-red-600 dark:border-neutral-800 dark:text-red-400">
      {$addDocumentsMessage}
    </p>
  {/if}
</header>
