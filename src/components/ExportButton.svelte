<script lang="ts">
  import { editorStore, activeDocument } from '../stores/editor';
  import {
    stripEmbeddedScripts,
    keepItemsEditable,
    securePdf,
    passwordProtect,
    savePassword,
    currentSaveProtection,
    compressionLevel,
  } from '../stores/exportOptions';
  import { assertSomethingToExport, currentExportSettings, exportDocument } from '../stores/exportDocument';
  import {
    downloadExportedPdf,
    isSigned,
    downloadPageOnlyPdf,
    exportPagesAsZip,
    downloadPagesZip,
    exportAllAsZip,
    downloadZip,
    exportMergedPdf,
    downloadMergedPdf,
    printPdfBytes,
    downloadCompressedPdf,
  } from '../lib/pdf/export';
  import { compressPdf, COMPRESSION_LEVELS, type CompressionLevel } from '../lib/pdf/compress';
  import { getCachedPdf } from '../lib/pdf/docCache';
  import { downloadAllImages, type Rect } from '../lib/pdf/embeddedImages';
  import { downloadPagesAsImages, type PageImageFormat } from '../lib/pdf/pageImages';
  import { applyProtection, hasProtection } from '../lib/pdf/password';
  import { formatFileSize } from '../lib/utils/fileValidation';
  import MergeOrderDialog from './MergeOrderDialog.svelte';
  import { openMarkdownExport } from '../stores/markdownExport';
  import { tooltip } from '../lib/utils/tooltip';

  type Action = 'save' | 'compress' | 'docx' | 'images' | 'pageImages' | 'pageOnly' | 'pagesZip' | 'all' | 'print' | 'merge';

  /** The save actions running now, each disabling its own menu item. */
  let busy: Partial<Record<Action, boolean>> = $state({});
  let compressNote: string | null = $state(null);
  let compressNoteTimeout: ReturnType<typeof setTimeout> | undefined;
  let showMergeDialog = $state(false);
  let showSaveMenu = $state(false);
  let saveMenuEl: HTMLElement | undefined = $state();
  let saveMenuToggleEl: HTMLElement | undefined = $state();
  let showPassword = $state(false);
  let error: string | null = $state(null);

  /** What a long save is doing now, shown under the Save button; `fraction` fills its bar. */
  interface Progress {
    label: string;
    fraction: number | null;
  }
  let progress: Partial<Record<Action, Progress>> = $state({});
  const shownProgress = $derived(Object.values(progress).find((p) => p) ?? null);

  /** Reports `done` of `total` steps of `action` (e.g. "Compressing images: 3 of 40"). */
  function stepProgress(action: Action, label: string, done: number, total: number, after: string) {
    progress[action] =
      done < total
        ? { label: `${label}: ${done + 1} of ${total}`, fraction: total > 0 ? done / total : null }
        : { label: after, fraction: null };
  }

  /** Runs one save action, marking it busy and showing its error (or `fallback`) if it fails. */
  async function run(action: Action, fallback: string, task: () => Promise<void>) {
    if (busy[action]) return;
    busy[action] = true;
    error = null;
    try {
      await task();
    } catch (e) {
      error = e instanceof Error ? e.message : fallback;
    } finally {
      busy[action] = false;
      delete progress[action];
    }
  }

  function onExportOne() {
    const doc = $activeDocument;
    if (!doc) return;
    run('save', 'Export failed', async () => {
      assertSomethingToExport(doc);
      downloadExportedPdf(await exportDocument(doc, { protection: currentSaveProtection() }), doc.file.name, isSigned(doc));
      editorStore.markDocumentExported(doc.id);
    });
  }

  // Saves everything added, like Save, then shrinks the result. Unlike Save it
  // also works on an untouched PDF, since making a file smaller is reason
  // enough to save it.
  function onExportCompressed(level: CompressionLevel) {
    const doc = $activeDocument;
    if (!doc) return;
    $compressionLevel = level;
    compressNote = null;
    clearTimeout(compressNoteTimeout);
    run('compress', 'Compression failed', async () => {
      const protection = currentSaveProtection();
      progress.compress = { label: 'Saving your changes…', fraction: null };
      const exported = await exportDocument(doc);
      progress.compress = { label: 'Reading the file…', fraction: null };
      // Protected after compressing: an encrypted file can't be rewritten.
      const result = await compressPdf(
        exported,
        hasProtection(protection) ? (d) => applyProtection(d, protection) : undefined,
        level,
        (done, total) => stepProgress('compress', 'Compressing images', done, total, 'Writing the file…'),
      );
      downloadCompressedPdf(result.bytes, doc.file.name);
      editorStore.markDocumentExported(doc.id);

      const before = doc.file.size;
      const saved = 1 - result.compressedSize / before;
      compressNote =
        saved >= 0.01
          ? `${formatFileSize(before)} → ${formatFileSize(result.compressedSize)} (${Math.round(saved * 100)}% smaller)`
          : `Already compact: ${formatFileSize(result.compressedSize)}`;
      compressNoteTimeout = setTimeout(() => (compressNote = null), 6000);
    });
  }

  // Saves everything added, like Save, then rebuilds it as a Word document.
  // Works on an untouched PDF too; no password, since Word can't open one.
  function onExportDocx() {
    const doc = $activeDocument;
    if (!doc) return;
    run('docx', 'Conversion failed', async () => {
      const bytes = await exportDocument(doc);
      // Loaded on first use, so the Word writer isn't in the main bundle.
      const { downloadPdfAsDocx } = await import('../lib/pdf/docx');
      await downloadPdfAsDocx(bytes, doc.file.name);
    });
  }

  // The pictures in the file as opened, at their stored resolution; anything
  // under a redaction box is left out, as it would be from the saved PDF.
  function onSaveImages() {
    const doc = $activeDocument;
    if (!doc) return;
    run('images', 'Failed to save the images', async () => {
      const scale = $editorStore.renderScale;
      const redacted = (page: number, image: Rect) =>
        doc.redactions.some(
          (r) =>
            r.page === page &&
            r.x / scale < image.x + image.width &&
            (r.x + r.width) / scale > image.x &&
            r.y / scale < image.y + image.height &&
            (r.y + r.height) / scale > image.y,
        );
      const pdfDoc = await getCachedPdf(doc.id, doc.file);
      const count = await downloadAllImages(pdfDoc, doc.file, doc.rotation, redacted);
      if (count === 0) error = 'No pictures found in this document.';
    });
  }

  // Every page with everything added, rendered as an image like the
  // thumbnail menu's "Save page as". No comments: a sticky note would only
  // show as an icon. No password either, since an image can't carry one.
  function onSavePagesAsImages(format: PageImageFormat) {
    const doc = $activeDocument;
    if (!doc) return;
    run('pageImages', 'Failed to save the pages as images', async () => {
      const bytes = await exportDocument(doc, { comments: [] });
      const pages = Array.from({ length: doc.pageCount }, (_, i) => i + 1);
      await downloadPagesAsImages(bytes, doc.file.name, pages, format);
    });
  }

  function onExportPageOnly() {
    const doc = $activeDocument;
    if (!doc) return;
    run('pageOnly', 'Export failed', async () => {
      assertSomethingToExport(doc);
      const bytes = await exportDocument(doc, { onlyPages: [doc.pageNumber], protection: currentSaveProtection() });
      downloadPageOnlyPdf(bytes, doc.file.name, doc.pageNumber);
      editorStore.markDocumentExported(doc.id);
    });
  }

  function onExportPagesZip() {
    const doc = $activeDocument;
    if (!doc) return;
    run('pagesZip', 'Export failed', async () => {
      assertSomethingToExport(doc);
      const zip = await exportPagesAsZip(doc, currentExportSettings(), currentSaveProtection(), (done, total) =>
        stepProgress('pagesZip', 'Saving pages', done, total, 'Zipping…'),
      );
      downloadPagesZip(zip, doc.file.name);
      editorStore.markDocumentExported(doc.id);
    });
  }

  // Printing an untouched PDF is a reason in itself, so nothing needs adding first.
  function onPrint() {
    const doc = $activeDocument;
    if (!doc) return;
    run('print', 'Print failed', async () => {
      // A password would make the print dialog ask for it, so printing only keeps the copy lock.
      printPdfBytes(await exportDocument(doc, { protection: { lockCopying: $securePdf } }));
      editorStore.markDocumentExported(doc.id);
    });
  }

  // Ctrl/Cmd+P prints and Ctrl/Cmd+S saves the PDF with everything added, instead of the browser
  // printing or saving the editor page.
  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && showSaveMenu) {
      showSaveMenu = false;
      return;
    }
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'p') {
      e.preventDefault();
      onPrint();
    } else if (key === 's') {
      e.preventDefault();
      if (!e.repeat) onExportOne();
    }
  }

  // A press anywhere outside the save menu closes it, the page included. In
  // the capture phase, since the page's own handlers stop propagation; the
  // press still goes on to whatever it landed on.
  function onWindowPointerDown(e: PointerEvent) {
    if (!showSaveMenu) return;
    const target = e.target as Node | null;
    if (target && (saveMenuEl?.contains(target) || saveMenuToggleEl?.contains(target))) return;
    showSaveMenu = false;
  }

  function onExportAll() {
    const documents = $editorStore.documents;
    if (documents.length === 0) {
      error = 'Add a PDF first.';
      return;
    }
    run('all', 'Export failed', async () => {
      const result = await exportAllAsZip(documents, currentExportSettings(), currentSaveProtection(), (done, total) =>
        stepProgress('all', 'Saving documents', done, total, 'Zipping…'),
      );
      if (result.exportedCount === 0) {
        error = 'Place a signature or draw a redaction on at least one document first.';
        return;
      }
      downloadZip(result.zipBlob);
      documents
        .filter((doc) => !result.skipped.includes(doc.file.name))
        .forEach((doc) => editorStore.markDocumentExported(doc.id));
      error = result.skipped.length > 0 ? `Skipped (nothing to export): ${result.skipped.join(', ')}` : null;
    });
  }

  function onOpenMergeDialog() {
    error = null;
    showSaveMenu = false;
    showMergeDialog = true;
  }

  function onCancelMerge() {
    showMergeDialog = false;
  }

  function onConfirmMerge(orderedIds: string[]) {
    const documents = $editorStore.documents;
    run('merge', 'Merge failed', async () => {
      downloadMergedPdf(await exportMergedPdf(documents, orderedIds, currentExportSettings(), currentSaveProtection()));
      documents.forEach((doc) => editorStore.markDocumentExported(doc.id));
      showMergeDialog = false;
    });
  }
</script>

<!-- Lives in the top Toolbar: Save is always one click away, whether or not
     the Signature panel is open. The chevron menu holds the other ways to
     save, grouped by output format, plus the export options. -->
{#snippet heading(label: string, divider: boolean)}
  <div
    role="presentation"
    class="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400
      {divider ? 'mt-1 border-t border-neutral-200 dark:border-neutral-700' : ''}"
  >
    {label}
  </div>
{/snippet}

<svelte:window onkeydown={onKeydown} onpointerdowncapture={onWindowPointerDown} />

<div class="relative flex items-center gap-1">
  <div class="flex overflow-hidden rounded-lg">
    <button
      type="button"
      class="flex items-center gap-1.5 bg-blue-600 px-3 py-1 text-sm font-medium text-white transition-colors
        hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      disabled={busy.save}
      use:tooltip={$passwordProtect
        ? 'Save this PDF with everything you added, protected with your password (Ctrl+S)'
        : 'Save this PDF with everything you added (Ctrl+S)'}
      onclick={onExportOne}
    >
      {#if $passwordProtect}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      {:else}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" />
        </svg>
      {/if}
      {busy.save ? 'Saving…' : 'Save'}
    </button>
    <button
      type="button"
      aria-label="More save options"
      aria-haspopup="true"
      aria-expanded={showSaveMenu}
      bind:this={saveMenuToggleEl}
      class="flex w-7 shrink-0 items-center justify-center border-l border-blue-700/40 bg-blue-600
        text-white transition-colors hover:bg-blue-700"
      onclick={() => (showSaveMenu = !showSaveMenu)}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
        <path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" />
      </svg>
    </button>
  </div>

  <button
    type="button"
    aria-label="Print this PDF"
    aria-keyshortcuts="Control+P"
    use:tooltip={'Print this PDF (Ctrl+P)'}
    class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors
      hover:bg-neutral-100 hover:text-neutral-800 disabled:cursor-not-allowed disabled:opacity-50
      dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
    disabled={busy.print}
    onclick={onPrint}
  >
    {#if busy.print}
      <svg viewBox="0 0 24 24" fill="none" class="h-3.5 w-3.5 animate-spin text-neutral-500 dark:text-neutral-400">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" opacity="0.25" />
        <path stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M21 12a9 9 0 0 0-9-9" />
      </svg>
    {:else}
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M6 9V3h12v6" />
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M6 18H4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"
        />
        <rect x="6" y="14" width="12" height="7" rx="1" />
      </svg>
    {/if}
  </button>

  {#if showSaveMenu}
    <div
      bind:this={saveMenuEl}
      role="menu"
      class="absolute right-0 top-full z-40 mt-1 max-h-[calc(100dvh-4rem)] w-72 overflow-y-auto rounded-lg border
        border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
    >
      {@render heading('PDF', false)}
      <div class="px-3 py-2 text-sm text-neutral-700 dark:text-neutral-200">
        <span class="block">{busy.compress ? 'Compressing…' : 'Save compressed'}</span>
        <span class="block text-xs text-neutral-500 dark:text-neutral-400">Smaller file: images are scaled down and re-encoded</span>
        <div class="mt-1.5 flex gap-1.5">
          {#each Object.entries(COMPRESSION_LEVELS) as [level, settings] (level)}
            <button
              type="button"
              role="menuitem"
              aria-label={`Save compressed, ${settings.label.toLowerCase()} compression`}
              use:tooltip={settings.description}
              class="flex-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors
                disabled:cursor-not-allowed disabled:opacity-50
                {$compressionLevel === level
                ? 'border-blue-500 text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50'
                : 'border-neutral-200 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800'}"
              disabled={busy.compress}
              onclick={() => {
                showSaveMenu = false;
                onExportCompressed(level as CompressionLevel);
              }}
            >
              {settings.label}
            </button>
          {/each}
        </div>
      </div>

      {#if ($activeDocument?.pageCount ?? 1) > 1}
        <button
          type="button"
          role="menuitem"
          class="block w-full px-3 py-2 text-left text-sm text-neutral-700 transition-colors
            hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50
            dark:text-neutral-200 dark:hover:bg-neutral-800"
          disabled={busy.pageOnly}
          onclick={() => {
            showSaveMenu = false;
            onExportPageOnly();
          }}
        >
          {busy.pageOnly ? 'Saving…' : `Save this page only (page ${$activeDocument?.pageNumber ?? 1})`}
        </button>

        <button
          type="button"
          role="menuitem"
          class="block w-full px-3 py-2 text-left text-sm text-neutral-700 transition-colors
            hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50
            dark:text-neutral-200 dark:hover:bg-neutral-800"
          disabled={busy.pagesZip}
          onclick={() => {
            showSaveMenu = false;
            onExportPagesZip();
          }}
        >
          {busy.pagesZip ? 'Zipping…' : 'Save each page as a separate PDF (ZIP)'}
        </button>
      {/if}

      {#if $editorStore.documents.length > 1}
        <button
          type="button"
          role="menuitem"
          class="block w-full px-3 py-2 text-left text-sm text-neutral-700 transition-colors
            hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50
            dark:text-neutral-200 dark:hover:bg-neutral-800"
          disabled={busy.all}
          onclick={() => {
            showSaveMenu = false;
            onExportAll();
          }}
        >
          {busy.all ? 'Zipping…' : 'Save all (ZIP)'}
        </button>

        <button
          type="button"
          role="menuitem"
          class="block w-full px-3 py-2 text-left text-sm text-neutral-700 transition-colors
            hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50
            dark:text-neutral-200 dark:hover:bg-neutral-800"
          disabled={busy.merge}
          onclick={onOpenMergeDialog}
        >
          <span class="block">{busy.merge ? 'Merging…' : 'Merge all into one PDF'}</span>
          <span class="block text-xs text-neutral-500 dark:text-neutral-400">
            Every open document ({$editorStore.documents.length}) in one file; pick the order first
          </span>
        </button>
      {/if}

      {@render heading('Image', true)}
      <button
        type="button"
        role="menuitem"
        class="block w-full px-3 py-2 text-left text-sm text-neutral-700 transition-colors
          hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50
          dark:text-neutral-200 dark:hover:bg-neutral-800"
        disabled={busy.images}
        onclick={() => {
          showSaveMenu = false;
          onSaveImages();
        }}
      >
        <span class="block">{busy.images ? 'Saving images…' : 'Save all images'}</span>
        <span class="block text-xs text-neutral-500 dark:text-neutral-400">Every picture in the PDF at full resolution (ZIP)</span>
      </button>

      <div class="flex items-center gap-2 px-3 py-2 text-sm text-neutral-700 dark:text-neutral-200">
        <span class="min-w-0 flex-1">
          <span class="block">{busy.pageImages ? 'Rendering pages…' : 'Save pages as images'}</span>
          <span class="block text-xs text-neutral-500 dark:text-neutral-400">
            {($activeDocument?.pageCount ?? 1) > 1 ? 'One image per page (ZIP)' : 'The page as one image'}
          </span>
        </span>
        {#each ['png', 'jpg'] as const as format (format)}
          <button
            type="button"
            role="menuitem"
            aria-label={`Save pages as ${format.toUpperCase()} images`}
            class="shrink-0 rounded-md border border-neutral-200 px-2 py-1 text-xs font-medium transition-colors
              hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50
              dark:border-neutral-700 dark:hover:bg-neutral-800"
            disabled={busy.pageImages}
            onclick={() => {
              showSaveMenu = false;
              onSavePagesAsImages(format);
            }}
          >
            {format.toUpperCase()}
          </button>
        {/each}
      </div>

      {@render heading('Word', true)}
      <button
        type="button"
        role="menuitem"
        class="block w-full px-3 py-2 text-left text-sm text-neutral-700 transition-colors
          hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50
          dark:text-neutral-200 dark:hover:bg-neutral-800"
        disabled={busy.docx}
        onclick={() => {
          showSaveMenu = false;
          onExportDocx();
        }}
      >
        <span class="block">{busy.docx ? 'Converting…' : 'Save as Word (.docx)'}</span>
        <span class="block text-xs text-neutral-500 dark:text-neutral-400">Editable text and pictures; tables and columns may shift</span>
      </button>

      {@render heading('Text', true)}
      <button
        type="button"
        role="menuitem"
        class="block w-full px-3 py-2 text-left text-sm text-neutral-700 transition-colors
          hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
        onclick={() => {
          showSaveMenu = false;
          openMarkdownExport();
        }}
      >
        <span class="block">Save as Markdown (.md)</span>
        <span class="block text-xs text-neutral-500 dark:text-neutral-400">Preview first, then save or copy</span>
      </button>

      <div class="mt-1 flex flex-col gap-2 border-t border-neutral-200 px-3 py-2 pt-3 dark:border-neutral-700">
        <label class="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
          <input
            type="checkbox"
            class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 text-blue-600
              focus:ring-blue-500 dark:border-neutral-600"
            bind:checked={$keepItemsEditable}
          />
          <span>Keep text, shapes, and images editable when reopened in RayPDF (signatures are always flattened)</span>
        </label>

        <label class="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
          <input
            type="checkbox"
            class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 text-blue-600
              focus:ring-blue-500 dark:border-neutral-600"
            bind:checked={$stripEmbeddedScripts}
          />
          <span>Strip embedded JavaScript from the PDF</span>
        </label>

        <label class="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
          <input
            type="checkbox"
            class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 text-blue-600
              focus:ring-blue-500 dark:border-neutral-600"
            bind:checked={$securePdf}
          />
          <span>Secure PDF (disable text/content copying)</span>
        </label>

        <label class="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
          <input
            type="checkbox"
            class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 text-blue-600
              focus:ring-blue-500 dark:border-neutral-600"
            bind:checked={$passwordProtect}
          />
          <span>Require a password to open</span>
        </label>
        {#if $passwordProtect}
          <div class="ml-5 flex flex-col gap-1">
            <div class="flex items-center gap-1">
              <!-- svelte-ignore a11y_autofocus -->
              <input
                type={showPassword ? 'text' : 'password'}
                autocomplete="new-password"
                placeholder="Password"
                aria-label="Password for the saved PDF"
                autofocus
                class="min-w-0 flex-1 rounded-md border border-neutral-200 bg-transparent px-2 py-1 text-xs
                  focus:outline-none focus:ring-1 focus:ring-blue-400 dark:border-neutral-700 dark:bg-neutral-900"
                bind:value={$savePassword}
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                use:tooltip={showPassword ? 'Hide password' : 'Show password'}
                class="flex h-6 w-6 shrink-0 items-center justify-center rounded text-neutral-500 dark:text-neutral-400
                  hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                onclick={() => (showPassword = !showPassword)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                  {#if showPassword}
                    <path stroke-linecap="round" d="M4 4l16 16" />
                  {/if}
                </svg>
              </button>
            </div>
            <span class="text-[11px] leading-snug text-neutral-500 dark:text-neutral-400">
              Saved PDFs will ask for it. It isn't stored, and there is no way to recover it.
            </span>
          </div>
        {/if}
      </div>
    </div>
  {/if}

  {#if shownProgress && !error && !showSaveMenu}
    <div
      role="status"
      aria-live="polite"
      class="absolute right-0 top-full z-30 mt-1 w-72 rounded-lg border border-neutral-200 bg-white px-3 py-2
        text-xs text-neutral-600 shadow dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
    >
      <span class="block tabular-nums">{shownProgress.label}</span>
      <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700">
        {#if shownProgress.fraction === null}
          <div class="h-full w-full animate-pulse rounded-full bg-blue-500/60"></div>
        {:else}
          <div
            class="h-full rounded-full bg-blue-500 transition-[width] duration-200"
            style:width={`${Math.max(4, shownProgress.fraction * 100)}%`}
          ></div>
        {/if}
      </div>
    </div>
  {:else if compressNote && !error}
    <div
      role="status"
      class="absolute right-0 top-full z-30 mt-1 flex w-72 items-start gap-2 rounded-lg border border-emerald-200
        bg-emerald-50 px-3 py-2 text-xs text-emerald-700 shadow dark:border-emerald-900 dark:bg-emerald-950
        dark:text-emerald-300"
    >
      <span class="flex-1">Saved compressed. {compressNote}</span>
      <button type="button" aria-label="Dismiss" class="shrink-0" onclick={() => (compressNote = null)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="h-3 w-3">
          <path stroke-linecap="round" d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  {/if}

  {#if error}
    <div
      role="alert"
      class="absolute right-0 top-full z-30 mt-1 flex w-72 items-start gap-2 rounded-lg border border-red-200
        bg-red-50 px-3 py-2 text-xs text-red-700 shadow dark:border-red-900 dark:bg-red-950 dark:text-red-300"
    >
      <span class="flex-1">{error}</span>
      <button type="button" aria-label="Dismiss" class="shrink-0 hover:text-red-900" onclick={() => (error = null)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="h-3 w-3">
          <path stroke-linecap="round" d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  {/if}
</div>

{#if showMergeDialog}
  <MergeOrderDialog
    documents={$editorStore.documents.map((doc) => ({ id: doc.id, name: doc.file.name }))}
    merging={!!busy.merge}
    onConfirm={onConfirmMerge}
    onCancel={onCancelMerge}
  />
{/if}