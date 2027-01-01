<script lang="ts">
  import { onMount } from 'svelte';
  import UploadCard from './components/UploadCard.svelte';
  import ThemeToggle from './components/ThemeToggle.svelte';
  import UpdateToast from './components/UpdateToast.svelte';
  import DownloadToast from './components/DownloadToast.svelte';
  import TextFieldMenu from './components/TextFieldMenu.svelte';
  import FeatureGrid from './components/FeatureGrid.svelte';
  import Faq from './components/Faq.svelte';
  import { editorStore, activeDocument } from './stores/editor';
  import { theme } from './stores/theme';
  import { isFileAccepted, formatFileSize, dedupeFiles, MAX_PDF_SIZE_BYTES } from './lib/utils/fileValidation';
  import { clearCachedPdf } from './lib/pdf/docCache';
  import { DOCUMENT_ACCEPT, toPdfFiles } from './lib/pdf/importFiles';
  import { addDocumentFiles, isDocumentFile } from './stores/addDocuments';
  import DriveButton from './components/DriveButton.svelte';

  // Loaded only when needed, so the front page doesn't download the editor
  // (or the verifier) and the libraries they pull in.
  const loadEditor = () => import('./components/EditorView.svelte');
  const loadVerify = () => import('./components/VerifyResults.svelte');

  // Once the front page is up and the browser is idle, fetch the editor (and
  // pdf.js with it) ahead of time, so opening the first PDF doesn't wait for it.
  onMount(() => {
    const warmUp = () => void loadEditor().catch(() => {}); // tried again when a PDF is opened
    if ('requestIdleCallback' in window) requestIdleCallback(warmUp, { timeout: 3000 });
    else setTimeout(warmUp, 1000);
  });

  let addPdfsError: string | null = $state(null);
  let isPageDragging = $state(false);
  let pageDragDepth = 0;

  const editor = $derived($editorStore);
  const active = $derived($activeDocument);

  // Files added on the front page open straight in the editor (several can be
  // picked or dropped at once, each becoming a tab). The front page's Verify
  // link adds them to be checked in place instead. Set by whoever adds the
  // files, not reset when the documents go, since they load asynchronously.
  let mode: 'edit' | 'verify' = $state('edit');

  // Clear the drag overlay when PDFs are added (including via drop on UploadCard).
  $effect(() => {
    editor.documents.length;
    pageDragDepth = 0;
    isPageDragging = false;
  });

  const readyForEditor = $derived(editor.documents.length > 0 && mode === 'edit');

  // Start fetching the editor as soon as PDFs are added (Verify can switch to it).
  $effect(() => {
    if (editor.documents.length > 0) loadEditor();
  });

  async function onPdfFiles(files: File[]) {
    mode = 'edit';
    const { pdfs, messages } = await toPdfFiles(files);
    addPdfsError = messages.length > 0 ? messages.join(' ') : null;
    const { unique } = dedupeFiles(pdfs);
    if (unique.length > 0) editorStore.loadPdfs(unique);
  }

  function onDriveFiles(files: File[]) {
    mode = 'edit';
    return addFiles(files);
  }

  let verifyInput: HTMLInputElement | undefined = $state();

  async function onVerifyFiles(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0) return;
    mode = 'verify';
    await addFiles(files);
  }

  /** Adds files from the picker, a drop, or Google Drive: opens them if nothing is open yet. */
  async function addFiles(files: File[]) {
    const typeOk = files.filter((f) => isFileAccepted(f, DOCUMENT_ACCEPT));
    const tooLarge = typeOk.filter((f) => f.size > MAX_PDF_SIZE_BYTES);
    const sized = typeOk.filter((f) => f.size <= MAX_PDF_SIZE_BYTES);
    const { pdfs, messages } = await toPdfFiles(sized);
    const { unique, duplicates } = dedupeFiles(
      pdfs,
      editor.documents.map((d) => d.file),
    );

    if (tooLarge.length > 0) {
      messages.push(`Skipped (over ${formatFileSize(MAX_PDF_SIZE_BYTES)}): ${tooLarge.map((f) => f.name).join(', ')}`);
    }
    if (duplicates.length > 0) {
      messages.push(`Already added: ${duplicates.map((f) => f.name).join(', ')}`);
    }
    addPdfsError = messages.length > 0 ? messages.join(' ') : null;

    if (unique.length === 0) return;
    if (editor.documents.length === 0) editorStore.loadPdfs(unique);
    else editorStore.addPdfs(unique);
  }

  function removeAllDocuments() {
    editor.documents.forEach((doc) => clearCachedPdf(doc.id));
    editorStore.reset();
    addPdfsError = null;
  }

  // Lets PDFs be dropped anywhere on the pre-editor screens, not just onto
  // the upload card — dragenter/dragleave bubble from every descendant, so a
  // depth counter is needed to know when the pointer has actually left the
  // page rather than just crossed into a child element.
  function isFileDrag(e: DragEvent): boolean {
    return !readyForEditor && !!e.dataTransfer?.types.includes('Files');
  }

  function onPageDragEnter(e: DragEvent) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    pageDragDepth++;
    isPageDragging = true;
  }

  function onPageDragOver(e: DragEvent) {
    if (isEditorFileDrag(e)) {
      e.preventDefault();
      return;
    }
    if (!isFileDrag(e)) return;
    e.preventDefault();
  }

  function onPageDragLeave(e: DragEvent) {
    if (!isFileDrag(e)) return;
    pageDragDepth = Math.max(0, pageDragDepth - 1);
    if (pageDragDepth === 0) isPageDragging = false;
  }

  // In the editor, files dropped anywhere (a page included, which leaves
  // documents to this) open as tabs of their own. Every file drag is taken,
  // so a stray drop never makes the browser leave the editor to open the file.
  function isEditorFileDrag(e: DragEvent): boolean {
    return readyForEditor && !!e.dataTransfer?.types.includes('Files');
  }

  async function onPageDrop(e: DragEvent) {
    if (isEditorFileDrag(e)) {
      e.preventDefault();
      const documents = Array.from(e.dataTransfer?.files ?? []).filter(isDocumentFile);
      if (documents.length > 0) await addDocumentFiles(documents);
      return;
    }
    if (!isFileDrag(e)) return;
    e.preventDefault();
    pageDragDepth = 0;
    isPageDragging = false;

    const dropped = Array.from(e.dataTransfer?.files ?? []);
    const typeOk = dropped.filter((f) => isFileAccepted(f, DOCUMENT_ACCEPT));
    if (typeOk.length === 0) {
      addPdfsError = 'Please drop PDF or Markdown files.';
      return;
    }
    // A drop on the front page opens the editor; one on Verify's results adds to them.
    if (editor.documents.length === 0) mode = 'edit';
    await addFiles(typeOk);
  }

  // Reflect the chosen theme on <html> so Tailwind's `dark:` variants apply.
  $effect(() => {
    document.documentElement.classList.toggle('dark', $theme === 'dark');
  });
</script>

<!-- The browser's own right-click menu never shows: there's the app's menu (TextFieldMenu for text fields) or none. -->
<svelte:window oncontextmenu={(e) => e.preventDefault()} />

<main
  class:min-h-screen={!readyForEditor}
  class:flex={readyForEditor}
  class:h-dvh={readyForEditor}
  class:flex-col={readyForEditor}
  ondragenter={onPageDragEnter}
  ondragover={onPageDragOver}
  ondragleave={onPageDragLeave}
  ondrop={onPageDrop}
>
  <UpdateToast />
  <DownloadToast />
  <TextFieldMenu />

  {#if isPageDragging}
    <div class="pointer-events-none fixed inset-4 z-50 flex items-center justify-center rounded-3xl border-4
      border-dashed border-blue-500 bg-blue-50/80 backdrop-blur-sm dark:bg-blue-950/80">
      <span class="text-xl font-medium text-blue-700 dark:text-blue-300">Drop your PDF anywhere</span>
    </div>
  {/if}
  {#if !readyForEditor}
    <div class="fixed right-4 top-4 z-10">
      <ThemeToggle />
    </div>

    <!-- Purely decorative glow behind the hero — sits below everything else. -->
    <div class="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div class="absolute left-1/2 top-[-12rem] h-[34rem] w-[60rem] -translate-x-1/2 rounded-full
        bg-blue-200/50 blur-3xl dark:bg-blue-900/25"></div>
    </div>

    <div class="mx-auto flex min-h-screen max-w-5xl flex-col items-center justify-center gap-8 px-6 py-16">
      <div class="text-center">
        <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600
          text-white shadow-lg shadow-blue-600/25">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-7 w-7">
            <path stroke-linecap="round" stroke-linejoin="round"
              d="M4 20l4-1 10-10a2.121 2.121 0 0 0-3-3L5 16l-1 4z" />
            <path stroke-linecap="round" stroke-linejoin="round" d="M13 7l3 3" />
          </svg>
        </div>
        <h1 class="text-4xl font-bold tracking-tight sm:text-5xl">RayPDF</h1>
        <p class="mx-auto mt-3 max-w-md text-neutral-600 dark:text-neutral-400">
          Sign, fill, edit, and protect your PDFs, all in one go.
        </p>
        <div class="mt-4 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50
          px-3 py-1 text-xs font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950
          dark:text-emerald-400">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
          100% local: your files never leave this device
        </div>
      </div>

      {#if editor.documents.length === 0}
        <!-- Step 1: add PDFs. -->
        <div class="w-full max-w-md">
          <UploadCard
            title="Add PDF"
            buttonLabel="Choose files"
            subtitle="or drop them here. Add several at once; Markdown files become PDFs."
            accept={DOCUMENT_ACCEPT}
            multiple
            errorMessage="Please choose PDF or Markdown files."
            maxSizeBytes={MAX_PDF_SIZE_BYTES}
            onFiles={onPdfFiles}
          />
          <!-- What a drop elsewhere on the page skipped (the card shows its own). -->
          {#if addPdfsError}
            <p class="mt-3 text-center text-sm text-red-600 dark:text-red-400" role="alert">{addPdfsError}</p>
          {/if}
          <div class="mt-3">
            <DriveButton variant="button" onFiles={onDriveFiles} />
          </div>
          <p class="mt-4 text-center text-sm text-neutral-600 dark:text-neutral-400">
            Got a PDF saved with RayPDF?
            <button
              type="button"
              class="font-medium text-blue-600 hover:underline dark:text-blue-400"
              onclick={() => verifyInput?.click()}>Verify it</button
            >
          </p>
          <input
            bind:this={verifyInput}
            data-verify-input
            type="file"
            accept="application/pdf,.pdf"
            multiple
            class="hidden"
            onchange={onVerifyFiles}
          />
        </div>
        <div class="mt-4 w-full">
          <FeatureGrid />
        </div>
        <div class="w-full max-w-3xl">
          <Faq />
        </div>
      {:else}
        <!-- Verify: every added PDF is checked in place, no editor needed. -->
        <div class="flex w-full max-w-md flex-col gap-4">
          {#await loadVerify() then { default: VerifyResults }}
            <VerifyResults documents={editor.documents} />
          {/await}
          {#if addPdfsError}
            <p class="text-center text-sm text-red-600 dark:text-red-400" role="alert">{addPdfsError}</p>
          {/if}
          <div class="flex items-center justify-between text-sm font-medium">
            <button
              type="button"
              class="text-neutral-600 hover:text-neutral-800 hover:underline dark:text-neutral-400
                dark:hover:text-neutral-200"
              onclick={removeAllDocuments}
            >
              ← Back
            </button>
            <button
              type="button"
              class="text-blue-600 hover:underline dark:text-blue-400"
              onclick={() => (mode = 'edit')}
            >
              Open in editor instead →
            </button>
          </div>
        </div>
      {/if}
    </div>
  {:else if active}
    {#await loadEditor() then { default: EditorView }}
      <EditorView />
    {/await}
  {/if}
</main>
