<script lang="ts">
  import { editorStore, activeDocument, canUndo, canRedo } from '../stores/editor';
  import {
    pageSidebarOpen,
    pageSidebarWidth,
    pageSidebarView,
    pageGridOpen,
    pageGridSize,
    PAGE_GRID_MIN_SIZE,
    PAGE_GRID_MAX_SIZE,
    PAGE_GRID_STEP,
    stepPageGridSize,
    narrowScreen,
    closePageDrawer,
    isTouch,
    PAGE_SIDEBAR_MIN_WIDTH,
    PAGE_SIDEBAR_MAX_WIDTH,
    PAGE_SIDEBAR_DEFAULT_WIDTH,
  } from '../stores/layout';
  import { currentSaveProtection } from '../stores/exportOptions';
  import { exportDocument } from '../stores/exportDocument';
  import { getCachedPdf } from '../lib/pdf/docCache';
  import { pageKeysOf } from '../lib/pdf/pageKeys';
  import { getTotalRotation, type PdfDocument } from '../lib/pdf/loader';
  import { PAGE_DRAG_TYPE } from '../lib/pdf/pageOps';
  import { orderAfterMove } from '../lib/pdf/pageOrder';
  import { downloadSelectedPagesPdf } from '../lib/pdf/export';
  import { downloadPagesAsImages, type PageImageFormat } from '../lib/pdf/pageImages';
  import { tooltip } from '../lib/utils/tooltip';
  import { watchNearView } from '../lib/utils/nearView';
  import PageThumbnail from './PageThumbnail.svelte';
  import HeadingList from './HeadingList.svelte';
  import ContextMenu, { type ContextMenuItem } from './ContextMenu.svelte';
  import { MENU_ICONS } from '../lib/utils/menuIcons';
  import { ocrStatus, recognizeText, isOcrRunning } from '../stores/ocr';
  import { openMarkdownExport } from '../stores/markdownExport';
  import { isDocumentFile } from '../stores/addDocuments';
  import { toPdfFiles } from '../lib/pdf/importFiles';
  import { formatFileSize, MAX_PDF_SIZE_BYTES } from '../lib/utils/fileValidation';

  // `grid`: the page grid view (pageGridOpen), the same thumbnails filling the
  // editor in rows instead of one column, for reordering many pages.
  let { grid = false }: { grid?: boolean } = $props();

  // The sidebar's other view: the document's headings. The grid is always thumbnails.
  const showHeadings = $derived(!grid && $pageSidebarView === 'headings');

  const views = [
    {
      view: 'thumbnails',
      label: 'Thumbnails',
      path: 'M5 4h14v6H5zM5 14h14v6H5z',
    },
    {
      view: 'headings',
      label: 'Headings',
      path: 'M4 6h16M8 12h12M8 18h12',
    },
  ] as const;

  let pdfDoc: PdfDocument | null = $state(null);
  let error: string | null = $state(null);

  // Only the identity of the document matters here. Depending on the whole $activeDocument object
  // would re-run the effect (and unmount the thumbnails, resetting scroll) on every page change.
  const docId = $derived($activeDocument?.id ?? null);
  const docFile = $derived($activeDocument?.file ?? null);

  // Reloads (from the shared cache — usually a no-op parse) whenever the active document or its
  // file changes. A new file for the same document (pages edited) keeps the old thumbnails on
  // screen until the new one is ready, so the list and its scroll position don't flash away.
  let loadedId: string | null = null;
  // The file `pdfDoc` was parsed from, for its page keys.
  let loadedFile: File | null = $state(null);
  $effect(() => {
    const id = docId;
    const file = docFile;
    if (id === null || !file) {
      pdfDoc = null;
      loadedFile = null;
      loadedId = null;
      return;
    }
    let cancelled = false;
    if (id !== loadedId) {
      pdfDoc = null;
      loadedFile = null;
      made = new Set();
    }
    error = null;
    getCachedPdf(id, file)
      .then((loaded) => {
        if (cancelled) return;
        pdfDoc = loaded;
        loadedFile = file;
        loadedId = id;
      })
      .catch((e) => {
        if (!cancelled) error = e instanceof Error ? e.message : 'Failed to load PDF';
      });
    return () => {
      cancelled = true;
    };
  });

  // Taken from the loaded parse rather than the document's pageCount, so the
  // list always matches the file the thumbnails are drawn from.
  const pageNumbers = $derived(
    Array.from({ length: (pdfDoc as PdfDocument | null)?.numPages ?? 0 }, (_, i) => i + 1),
  );
  // Each page's key (lib/pdf/pageKeys.ts): the list is keyed by it, so after a
  // reorder (or its undo) a thumbnail moves with its canvas instead of being drawn again.
  const pageKeys = $derived(loadedFile ? pageKeysOf(loadedFile, pageNumbers.length) : []);
  const activePageNumber = $derived($activeDocument?.pageNumber ?? 1);
  const activeRotation = $derived($activeDocument?.rotation ?? 0);

  // Only thumbnails that have been near the visible part of the list exist:
  // the others are an empty box of the same size, so a 500-page PDF doesn't
  // build and draw 500 of them up front. The margin starts the next few just
  // before they come into view. Once made they stay, drawing and focus included.
  let nearView: ReadonlySet<string> = $state.raw(new Set());
  let made: ReadonlySet<string> = $state.raw(new Set());
  const trackThumbnail = watchNearView('[data-thumbnail-scroll]', '600px 0px', (near) => {
    nearView = near;
    if ([...near].some((key) => !made.has(key))) made = new Set([...made, ...near]);
  });

  // Keep the current page's thumbnail in view as the user pages through a long document.
  function keepInView(node: HTMLElement, isActive: () => boolean) {
    $effect(() => {
      if (isActive()) node.scrollIntoView({ block: 'nearest' });
    });
  }

  const renderScale = $derived($editorStore.renderScale);

  // Each page's redaction boxes, so the thumbnails show them blacked out.
  const NO_BOXES: never[] = [];
  const redactionsByPage = $derived(
    ($activeDocument?.redactions ?? []).reduce(
      (groups, box) => groups.set(box.page, [...(groups.get(box.page) ?? []), box]),
      new Map<number, { x: number; y: number; width: number; height: number }[]>(),
    ),
  );

  // Space reserved for thumbnails that haven't rendered yet (see PageThumbnail),
  // using the first page's shape — most documents use one page size throughout.
  let placeholderAspect = $state(1 / Math.SQRT2);
  $effect(() => {
    const doc = pdfDoc;
    const rotation = activeRotation;
    if (!doc) return;
    doc
      .getPage(1)
      .then((page) => {
        const viewport = page.getViewport({ scale: 1, rotation: getTotalRotation(page, rotation) });
        placeholderAspect = viewport.width / viewport.height;
      })
      .catch(() => {});
  });

  // Page edits rewrite the whole file, so only one runs at a time.
  let busy = $state(false);
  let pageError: string | null = $state(null);

  async function runPageEdit(edit: () => Promise<void>, failure: string) {
    if (busy) return;
    busy = true;
    pageError = null;
    try {
      await edit();
    } catch (err) {
      pageError = err instanceof Error ? err.message : failure;
    } finally {
      busy = false;
    }
  }

  // Multi-page selection: Ctrl/⌘-click toggles a page, Shift-click selects a
  // range, and each thumbnail's checkbox toggles it too. A plain click just
  // navigates and clears the selection. Kept sorted.
  let selected: number[] = $state([]);
  let anchor: number | null = null;
  const selectedSet = $derived(new Set(selected));
  const selecting = $derived(selected.length > 0);

  function clearSelection() {
    selected = [];
    anchor = null;
  }

  // A different document has different pages.
  $effect(() => {
    void docId;
    clearSelection();
  });

  // Undo or a page edit can shorten the document under the selection.
  $effect(() => {
    const count = pageNumbers.length;
    if (count > 0 && selected.some((p) => p > count)) selected = selected.filter((p) => p <= count);
  });

  function range(from: number, to: number): number[] {
    const [lo, hi] = from < to ? [from, to] : [to, from];
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  }

  function togglePage(pageNumber: number) {
    selected = selectedSet.has(pageNumber)
      ? selected.filter((p) => p !== pageNumber)
      : [...selected, pageNumber].sort((a, b) => a - b);
    anchor = pageNumber;
  }

  function onThumbnailClick(e: MouseEvent, pageNumber: number) {
    if (e.shiftKey) {
      const from = anchor ?? activePageNumber;
      const extra = e.ctrlKey || e.metaKey ? selected : [];
      selected = [...new Set([...extra, ...range(from, pageNumber)])].sort((a, b) => a - b);
    } else if (e.ctrlKey || e.metaKey) {
      // Starting a selection includes the page being viewed, like a file list.
      if (!selecting && pageNumber !== activePageNumber) selected = [activePageNumber];
      togglePage(pageNumber);
    } else if (selecting && isTouch()) {
      // There's no Ctrl to hold: once one page is ticked, a tap ticks another.
      togglePage(pageNumber);
      return;
    } else {
      clearSelection();
      anchor = pageNumber;
      if (!grid) closePageDrawer();
    }
    editorStore.goToPage(pageNumber);
  }

  function selectAll() {
    selected = [...pageNumbers];
  }

  const canDeleteSelected = $derived(selecting && selected.length < pageNumbers.length);

  function deleteSelected() {
    if (!canDeleteSelected) return;
    const pages = selected;
    runPageEdit(async () => {
      await editorStore.deletePages(pages);
      clearSelection();
    }, 'Failed to delete the pages');
  }

  function rotateSelected(delta: number) {
    const pages = selected;
    runPageEdit(() => editorStore.rotatePages(pages, delta), 'Failed to rotate the pages');
  }

  // Saves just the given pages, with everything placed on them, as one PDF,
  // or as images (one per page, zipped when there are several).
  async function exportPages(pages: number[], format: 'pdf' | PageImageFormat = 'pdf') {
    const doc = $activeDocument;
    if (!doc || pages.length === 0 || busy) return;
    busy = true;
    pageError = null;
    try {
      const bytes = await exportDocument(doc, {
        // Comments are notes, not page content, so images leave them out (like screenshots).
        comments: format === 'pdf' ? doc.comments : [],
        onlyPages: pages,
        protection: format === 'pdf' ? currentSaveProtection() : {},
      });
      if (format === 'pdf') downloadSelectedPagesPdf(bytes, doc.file.name, pages);
      else await downloadPagesAsImages(bytes, doc.file.name, pages, format);
      // Some pages aren't a saved copy of the PDF, so the tab still warns before closing.
    } catch (err) {
      pageError = err instanceof Error ? err.message : 'Failed to export the pages';
    } finally {
      busy = false;
    }
  }

  // Thumbnail render scale for the current width: enough for a letter-size
  // page (612pt) to fill the column, in steps so a drag doesn't re-render
  // on every pixel, and never below the original 0.22.
  const THUMB_SCALE_STEP = 0.11;
  const thumbWidth = $derived(grid ? $pageGridSize - 12 : $pageSidebarWidth - 34);
  const thumbScale = $derived(
    Math.max(0.22, Math.ceil(thumbWidth / 612 / THUMB_SCALE_STEP) * THUMB_SCALE_STEP),
  );

  function openPage(pageNumber: number) {
    editorStore.goToPage(pageNumber);
    pageGridOpen.set(false);
  }

  // Resizing by dragging the sidebar's right edge (or arrow keys on it).
  let resizing = $state(false);
  let resizeStart = { pointerX: 0, width: 0 };

  function setWidth(width: number) {
    pageSidebarWidth.set(Math.round(Math.min(Math.max(width, PAGE_SIDEBAR_MIN_WIDTH), PAGE_SIDEBAR_MAX_WIDTH)));
  }

  function onResizePointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    resizing = true;
    resizeStart = { pointerX: e.clientX, width: $pageSidebarWidth };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onResizePointerMove(e: PointerEvent) {
    if (resizing) setWidth(resizeStart.width + e.clientX - resizeStart.pointerX);
  }

  function onResizePointerUp() {
    resizing = false;
  }

  function onResizeKeydown(e: KeyboardEvent) {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === 'ArrowLeft') setWidth($pageSidebarWidth - step);
    else if (e.key === 'ArrowRight') setWidth($pageSidebarWidth + step);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  // Right-click menu on a thumbnail. Right-clicking a page that's part of the
  // selection acts on the whole selection; any other page becomes the only
  // one selected first, like a file manager.
  let menu: { x: number; y: number; items: ContextMenuItem[] } | null = $state(null);

  function onThumbnailContextMenu(e: MouseEvent, pageNumber: number) {
    if (busy) return;
    e.preventDefault();
    if (!selectedSet.has(pageNumber)) clearSelection();
    const pages = selectedSet.has(pageNumber) ? selected : [pageNumber];
    const many = pages.length > 1;
    const count = many ? `${pages.length} pages` : 'page';
    const canDelete = pages.length < pageNumbers.length;

    const items: ContextMenuItem[] = [
      ...(grid && !many
        ? [{ label: 'Open page', icon: MENU_ICONS.select, onSelect: () => openPage(pageNumber) }]
        : []),
      {
        label: many ? `Rotate ${count} left` : 'Rotate left',
        separatorBefore: grid && !many,
        icon: MENU_ICONS.rotateLeft,
        onSelect: () => runPageEdit(() => editorStore.rotatePages(pages, -90), 'Failed to rotate'),
      },
      {
        label: many ? `Rotate ${count} right` : 'Rotate right',
        icon: MENU_ICONS.rotateRight,
        onSelect: () => runPageEdit(() => editorStore.rotatePages(pages, 90), 'Failed to rotate'),
      },
      ...(many
        ? []
        : [
            {
              label: grid ? 'Move page left' : 'Move page up',
              icon: MENU_ICONS.moveUp,
              disabled: pageNumber === 1,
              onSelect: () => {
                clearSelection();
                runPageEdit(() => editorStore.movePage(pageNumber, pageNumber - 1), 'Failed to move the page');
              },
            },
            {
              label: grid ? 'Move page right' : 'Move page down',
              icon: MENU_ICONS.moveDown,
              disabled: pageNumber === pageNumbers.length,
              onSelect: () => {
                clearSelection();
                runPageEdit(() => editorStore.movePage(pageNumber, pageNumber + 1), 'Failed to move the page');
              },
            },
            {
              label: 'Duplicate',
              icon: MENU_ICONS.duplicate,
              onSelect: () => {
                clearSelection();
                runPageEdit(() => editorStore.duplicatePage(pageNumber), 'Failed to duplicate the page');
              },
            },
            {
              label: 'Insert blank page after',
              icon: MENU_ICONS.insert,
              onSelect: () => {
                clearSelection();
                runPageEdit(() => editorStore.insertBlankPage(pageNumber), 'Failed to insert a page');
              },
            },
          ]),
      {
        label: many ? `Recognize text on ${count}` : 'Recognize text',
        icon: MENU_ICONS.recognize,
        separatorBefore: true,
        disabled: isOcrRunning($ocrStatus),
        onSelect: () => recognizeText(pages),
      },
      {
        label: many ? `Save ${count} as` : 'Save page as',
        icon: MENU_ICONS.save,
        children: [
          { label: 'PDF', onSelect: () => exportPages(pages, 'pdf') },
          { label: many ? 'PNG (ZIP)' : 'PNG', onSelect: () => exportPages(pages, 'png') },
          { label: many ? 'JPG (ZIP)' : 'JPG', onSelect: () => exportPages(pages, 'jpg') },
          { label: 'Markdown', onSelect: () => openMarkdownExport(pages) },
        ],
      },
      many
        ? { label: 'Clear selection', icon: MENU_ICONS.clear, hint: 'Esc', separatorBefore: true, onSelect: clearSelection }
        : {
            label: 'Select page',
            icon: MENU_ICONS.select,
            separatorBefore: true,
            onSelect: () => togglePage(pageNumber),
          },
      {
        label: 'Select all pages',
        icon: MENU_ICONS.select,
        hint: 'Ctrl+A',
        disabled: selected.length === pageNumbers.length,
        onSelect: selectAll,
      },
      {
        label: many ? `Delete ${count}` : 'Delete page',
        icon: MENU_ICONS.delete,
        hint: 'Del',
        danger: true,
        separatorBefore: true,
        disabled: !canDelete,
        onSelect: () => {
          clearSelection();
          runPageEdit(() => editorStore.deletePages(pages), 'Failed to delete');
        },
      },
    ];

    menu = { x: e.clientX, y: e.clientY, items };
  }

  // In the grid, Ctrl+wheel (or a touchpad pinch) sizes the thumbnails, a
  // step per mouse notch, instead of zooming the browser.
  const GRID_WHEEL_STEP = 50;
  let gridWheelTotal = 0;
  let lastGridWheel = 0;

  function onGridWheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (e.timeStamp - lastGridWheel > 300) gridWheelTotal = 0;
    lastGridWheel = e.timeStamp;
    gridWheelTotal += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
    if (Math.abs(gridWheelTotal) < GRID_WHEEL_STEP) return;
    stepPageGridSize(gridWheelTotal < 0 ? 1 : -1);
    gridWheelTotal = 0;
  }

  $effect(() => {
    if (!grid) return;
    window.addEventListener('wheel', onGridWheel, { passive: false });
    return () => window.removeEventListener('wheel', onGridWheel);
  });

  function onSidebarKeydown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      selectAll();
    } else if (selecting && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      deleteSelected();
    } else if (selecting && e.key === 'Escape') {
      e.stopPropagation();
      clearSelection();
    }
  }

  // Drag-and-drop reordering. Dragging a page that's part of the selection
  // moves every selected page, in order. `dropBefore` is the slot they would
  // land in: the page number they would be inserted before, or pageCount + 1
  // for the very end. In the grid, the slot comes from the left or right half
  // of the page under the pointer; in the column, the top or bottom half.
  let draggedPages: number[] | null = $state(null);
  let dropBefore: number | null = $state(null);
  const draggedSet = $derived(new Set<number>(draggedPages ?? []));

  // Whether dropping now would change the order at all.
  const dropMoves = $derived(
    draggedPages !== null &&
      dropBefore !== null &&
      orderAfterMove(pageNumbers.length, draggedPages, dropBefore).some((p, i) => p !== i + 1),
  );

  function onDragStart(e: DragEvent, pageNumber: number) {
    if (busy || !e.dataTransfer) return;
    draggedPages = selectedSet.has(pageNumber) && selected.length > 1 ? [...selected] : [pageNumber];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(PAGE_DRAG_TYPE, draggedPages.join(','));
  }

  function onDragOver(e: DragEvent, pageNumber: number) {
    if (draggedPages === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const firstHalf = grid ? e.clientX < rect.left + rect.width / 2 : e.clientY < rect.top + rect.height / 2;
    dropBefore = firstHalf ? pageNumber : pageNumber + 1;
  }

  function resetDrag() {
    draggedPages = null;
    dropBefore = null;
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    const pages = draggedPages;
    const before = dropBefore;
    const moves = dropMoves;
    resetDrag();
    if (pages === null || before === null || !moves) return;

    clearSelection();
    runPageEdit(
      () => editorStore.movePages(pages, before),
      pages.length > 1 ? 'Failed to move the pages' : 'Failed to move the page',
    );
  }

  // PDF or Markdown files dragged in from outside: dropped between two
  // thumbnails, their pages are inserted there (instead of opening as tabs,
  // which App does for files dropped anywhere else). `fileDropBefore` is the
  // slot, like `dropBefore`, taken from the nearest thumbnail's middle.
  let fileDropBefore: number | null = $state(null);
  let asideEl: HTMLElement | null = $state(null);

  function isFileDrag(e: DragEvent): boolean {
    return draggedPages === null && !!e.dataTransfer?.types.includes('Files');
  }

  // The slot nearest a point. In the grid: the first page on the pointer's row
  // (or a later row) whose middle is right of the pointer.
  function slotAt(clientX: number, clientY: number): number {
    const items = asideEl?.querySelectorAll<HTMLElement>('[data-page-thumb]') ?? [];
    for (const item of items) {
      const rect = item.getBoundingClientRect();
      if (!grid) {
        if (clientY < rect.top + rect.height / 2) return Number(item.dataset.pageThumb);
      } else if (clientY < rect.top || (clientY <= rect.bottom && clientX < rect.left + rect.width / 2)) {
        return Number(item.dataset.pageThumb);
      }
    }
    return pageNumbers.length + 1;
  }

  function onFileDragOver(e: DragEvent) {
    if (!isFileDrag(e) || !pdfDoc) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    fileDropBefore = slotAt(e.clientX, e.clientY);
  }

  function onFileDragLeave(e: DragEvent) {
    if (!asideEl?.contains(e.relatedTarget as Node | null)) fileDropBefore = null;
  }

  async function onFileDrop(e: DragEvent) {
    const before = fileDropBefore;
    fileDropBefore = null;
    if (!isFileDrag(e) || !pdfDoc || before === null) return;
    // Taken here, so App doesn't also open the files as tabs.
    e.preventDefault();
    e.stopPropagation();

    const dropped = Array.from(e.dataTransfer?.files ?? []);
    const documents = dropped.filter(isDocumentFile);
    const tooLarge = documents.filter((f) => f.size > MAX_PDF_SIZE_BYTES);
    const sized = documents.filter((f) => f.size <= MAX_PDF_SIZE_BYTES);
    const messages: string[] = [];
    if (documents.length < dropped.length) messages.push('Only PDF or Markdown files can be inserted.');
    if (tooLarge.length > 0) {
      messages.push(`Skipped (over ${formatFileSize(MAX_PDF_SIZE_BYTES)}): ${tooLarge.map((f) => f.name).join(', ')}`);
    }

    await runPageEdit(async () => {
      const { pdfs, messages: converted } = await toPdfFiles(sized);
      messages.push(...converted);
      if (pdfs.length > 0) {
        clearSelection();
        await editorStore.insertPdfs(pdfs, before - 1);
      }
    }, 'Failed to insert the PDF');
    if (messages.length > 0 && !pageError) pageError = messages.join(' ');
  }

  // Whether the drop indicator line should show above/below this page — hidden
  // when dropping would leave the page where it is.
  function showIndicator(slot: number): boolean {
    if (fileDropBefore !== null) return fileDropBefore === slot;
    return dropBefore === slot && dropMoves;
  }

  // The drop line: across the top (or bottom) of a page in the column, down
  // its left (or right) side in the grid.
  const indicatorBefore = $derived(
    grid ? '-left-2 top-0 bottom-0 w-0.5' : '-top-1.5 left-0 right-0 h-0.5',
  );
  const indicatorAfter = $derived(
    grid ? '-right-2 top-0 bottom-0 w-0.5' : '-bottom-1.5 left-0 right-0 h-0.5',
  );

  const actionButtonClass =
    'flex h-6 w-6 items-center justify-center rounded text-neutral-600 transition-colors hover:bg-neutral-100 ' +
    'hover:text-neutral-900 disabled:pointer-events-none disabled:opacity-40 dark:text-neutral-300 ' +
    'dark:hover:bg-neutral-700 dark:hover:text-white';
</script>

{#if grid || $pageSidebarOpen}
  <div
    class="flex flex-col {grid
      ? 'relative min-w-0 flex-1'
      : $narrowScreen
        ? 'absolute inset-y-0 left-0 z-[68] max-w-[80vw] shadow-2xl'
        : 'relative shrink-0'}"
    style:width={grid ? null : `${$pageSidebarWidth}px`}
  >
  {#if grid}
    <div
      class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-200 bg-white px-4 py-2
        text-sm dark:border-neutral-800 dark:bg-neutral-950"
    >
      <span class="font-medium">
        {pageNumbers.length} {pageNumbers.length === 1 ? 'page' : 'pages'}
      </span>
      <span class="text-xs text-neutral-500 touch:hidden dark:text-neutral-400">
        Drag pages to reorder · Ctrl/Shift-click to select several · double-click to open
      </span>
      <div class="ml-auto flex items-center gap-1">
        <button
          type="button"
          class="{actionButtonClass} !h-7 !w-7"
          aria-label="Undo"
          use:tooltip={'Undo (Ctrl+Z)'}
          disabled={busy || !$canUndo}
          onclick={() => editorStore.undo()}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />
          </svg>
        </button>
        <button
          type="button"
          class="{actionButtonClass} !h-7 !w-7"
          aria-label="Redo"
          use:tooltip={'Redo (Ctrl+Shift+Z)'}
          disabled={busy || !$canRedo}
          onclick={() => editorStore.redo()}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 15l6-6m0 0-6-6m6 6H9a6 6 0 0 0 0 12h3" />
          </svg>
        </button>
        <div class="ml-2 max-sm:hidden flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
          <button
            type="button"
            class="{actionButtonClass} !h-7 !w-7"
            aria-label="Smaller thumbnails"
            use:tooltip={'Smaller thumbnails (Ctrl+−)'}
            disabled={$pageGridSize <= PAGE_GRID_MIN_SIZE}
            onclick={() => stepPageGridSize(-1)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5" aria-hidden="true">
              <rect x="4" y="4" width="7" height="7" rx="1" /><rect x="13" y="4" width="7" height="7" rx="1" />
              <rect x="4" y="13" width="7" height="7" rx="1" /><rect x="13" y="13" width="7" height="7" rx="1" />
            </svg>
          </button>
          <input
            type="range"
            aria-label="Thumbnail size"
            min={PAGE_GRID_MIN_SIZE}
            max={PAGE_GRID_MAX_SIZE}
            step={PAGE_GRID_STEP}
            class="w-28 accent-blue-600"
            bind:value={$pageGridSize}
          />
          <button
            type="button"
            class="{actionButtonClass} !h-7 !w-7"
            aria-label="Bigger thumbnails"
            use:tooltip={'Bigger thumbnails (Ctrl+=)'}
            disabled={$pageGridSize >= PAGE_GRID_MAX_SIZE}
            onclick={() => stepPageGridSize(1)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="2" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          class="ml-3 rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white transition-colors
            hover:bg-blue-700"
          use:tooltip={'Back to the pages (Esc)'}
          onclick={() => pageGridOpen.set(false)}
        >
          Done
        </button>
      </div>
    </div>
  {/if}
  {#if !grid}
    <div
      role="group"
      aria-label="Sidebar view"
      class="flex shrink-0 gap-1 border-b border-r border-neutral-200 bg-neutral-50 px-3 py-1.5
        dark:border-neutral-800 dark:bg-neutral-900"
    >
      {#each views as { view, label, path } (view)}
        {@const isOn = $pageSidebarView === view}
        <button
          type="button"
          aria-label={label}
          aria-pressed={isOn}
          use:tooltip={label}
          class="flex h-7 flex-1 items-center justify-center rounded-md transition-colors {isOn
            ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
            : 'text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'}"
          onclick={() => pageSidebarView.set(view)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d={path} />
          </svg>
        </button>
      {/each}
    </div>
  {/if}
  {#if showHeadings}
    <div class="min-h-0 flex-1 overflow-y-auto border-r border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900">
      {#if error}
        <p class="p-3 text-xs text-red-600">{error}</p>
      {:else if pdfDoc}
        {#key docId}
          <HeadingList {pdfDoc} {pageKeys} rotation={activeRotation} />
        {/key}
      {/if}
    </div>
  {:else}
  <!-- Keyboard shortcuts for the selection (Ctrl+A, Delete, Escape) arrive
       from whichever thumbnail or checkbox has focus. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <aside
    data-thumbnail-scroll
    class="min-h-0 w-full flex-1 select-none overflow-y-auto bg-neutral-50 dark:bg-neutral-900 {grid
      ? 'grid content-start justify-center gap-4 p-6 max-sm:px-3'
      : 'flex flex-col gap-2 border-r border-neutral-200 p-3 dark:border-neutral-800'}"
    style:grid-template-columns={grid ? `repeat(auto-fill, min(${$pageGridSize}px, calc(50% - 8px)))` : null}
    class:opacity-60={busy}
    aria-busy={busy}
    bind:this={asideEl}
    onkeydown={onSidebarKeydown}
    ondragover={onFileDragOver}
    ondragleave={onFileDragLeave}
    ondrop={onFileDrop}
  >
    {#if error}
      <p class="text-xs text-red-600">{error}</p>
    {:else if pdfDoc}
      {#if selecting}
        <div
          class="sticky z-10 col-span-full flex border-b border-neutral-200 bg-neutral-50/95 py-2 backdrop-blur
            dark:border-neutral-800 dark:bg-neutral-900/95 {grid
            ? '-top-6 -mx-6 -mt-6 flex-row items-center justify-center gap-6 px-6'
            : '-top-3 -mx-3 -mt-3 flex-col gap-1.5 px-3'}"
        >
          <div class="flex items-center justify-between gap-2 text-[11px] text-neutral-600 dark:text-neutral-300">
            <span class="font-medium">
              {selected.length} {selected.length === 1 ? 'page' : 'pages'} selected
            </span>
            <button
              type="button"
              class={actionButtonClass}
              aria-label="Clear selection"
              use:tooltip={'Clear selection (Esc)'}
              onclick={clearSelection}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
                <path stroke-linecap="round" d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div class="flex items-center justify-between {grid ? 'gap-2' : ''}">
            <button
              type="button"
              class={actionButtonClass}
              aria-label="Select all pages"
              use:tooltip={'Select all pages (Ctrl+A)'}
              disabled={busy || selected.length === pageNumbers.length}
              onclick={selectAll}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
                <rect x="4" y="4" width="16" height="16" rx="2" />
                <path stroke-linecap="round" stroke-linejoin="round" d="m8 12 3 3 5-6" />
              </svg>
            </button>
            <button
              type="button"
              class={actionButtonClass}
              aria-label="Rotate selected pages left"
              use:tooltip={'Rotate selected pages left'}
              disabled={busy}
              onclick={() => rotateSelected(-90)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 3v5h5" />
              </svg>
            </button>
            <button
              type="button"
              class={actionButtonClass}
              aria-label="Rotate selected pages right"
              use:tooltip={'Rotate selected pages right'}
              disabled={busy}
              onclick={() => rotateSelected(90)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 3v5h-5" />
              </svg>
            </button>
            <button
              type="button"
              class={actionButtonClass}
              aria-label="Save selected pages as a PDF"
              use:tooltip={'Save selected pages as a PDF'}
              disabled={busy}
              onclick={() => exportPages(selected)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" />
              </svg>
            </button>
            <button
              type="button"
              class="{actionButtonClass} hover:!bg-red-50 hover:!text-red-600 dark:hover:!bg-red-950"
              aria-label="Delete selected pages"
              use:tooltip={canDeleteSelected ? 'Delete selected pages (Delete)' : "Every page can't be deleted"}
              disabled={busy || !canDeleteSelected}
              onclick={deleteSelected}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
              </svg>
            </button>
          </div>
        </div>
      {/if}
      {#if pageError}
        <p class="col-span-full text-xs text-red-600 dark:text-red-400">{pageError}</p>
      {/if}
      {#each pageNumbers as pageNumber, i (pageKeys[i] ?? String(pageNumber))}
        {@const isActive = pageNumber === activePageNumber}
        {@const key = pageKeys[i] ?? String(pageNumber)}
        <div
          role="listitem"
          data-page-thumb={pageNumber}
          draggable={!busy && pageNumbers.length > 1}
          class="group relative cursor-grab active:cursor-grabbing"
          class:opacity-40={draggedSet.has(pageNumber)}
          use:trackThumbnail={key}
          use:keepInView={() => isActive}
          ondragstart={(e) => onDragStart(e, pageNumber)}
          ondragover={(e) => onDragOver(e, pageNumber)}
          ondrop={onDrop}
          ondragend={resetDrag}
          ondblclick={() => {
            if (grid) openPage(pageNumber);
          }}
          oncontextmenu={(e) => onThumbnailContextMenu(e, pageNumber)}
        >
          {#if showIndicator(pageNumber)}
            <div class="pointer-events-none absolute {indicatorBefore} rounded bg-blue-500"></div>
          {/if}
          {#if made.has(key)}
            <PageThumbnail
              {pdfDoc}
              {pageNumber}
              pageKey={pageKeys[i] ?? ''}
              rotation={activeRotation}
              {isActive}
              isSelected={selectedSet.has(pageNumber)}
              {placeholderAspect}
              scale={thumbScale}
              onSelect={(e) => onThumbnailClick(e, pageNumber)}
              redactions={redactionsByPage.get(pageNumber) ?? NO_BOXES}
              {renderScale}
              nearView={nearView.has(key)}
            />

            <!-- Selection checkbox: on hover, and on every page once a selection exists. -->
            <input
              type="checkbox"
              aria-label="Select page {pageNumber}"
              use:tooltip={'Select this page (or Ctrl/Shift-click pages)'}
              class="absolute bottom-1.5 left-2 h-3.5 w-3.5 cursor-pointer rounded border-neutral-300 text-blue-600
                transition-opacity focus:ring-blue-500 dark:border-neutral-600 {selecting
                ? 'opacity-100'
                : 'opacity-0 touch:opacity-100 group-hover:opacity-100 focus:opacity-100'}"
              checked={selectedSet.has(pageNumber)}
              disabled={busy}
              onclick={(e) => {
                e.stopPropagation();
                if (e.shiftKey && anchor !== null) {
                  selected = [...new Set([...selected, ...range(anchor, pageNumber)])].sort((a, b) => a - b);
                } else {
                  togglePage(pageNumber);
                }
                // A range can leave an already-selected box ticked, which the
                // browser just unticked — put it back in line with the state.
                e.currentTarget.checked = selected.includes(pageNumber);
              }}
            />
            <!-- The right-click menu, where there's no right-click. -->
            <button
              type="button"
              aria-label="Page {pageNumber} actions"
              class="absolute bottom-0 right-0.5 hidden h-7 w-8 items-center justify-center rounded-md text-neutral-500
                touch:flex dark:text-neutral-400"
              onclick={(e) => onThumbnailContextMenu(e, pageNumber)}
            >
              <svg viewBox="0 0 24 24" fill="currentColor" class="h-4 w-4" aria-hidden="true">
                <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
              </svg>
            </button>
          {:else}
            <!-- The same box as a PageThumbnail that isn't drawn yet. -->
            <div class="flex w-full flex-col items-center gap-1 border-2 border-transparent p-1">
              <div class="w-full rounded bg-white shadow-sm" style:aspect-ratio={String(placeholderAspect)}></div>
              <span class="text-[11px] text-neutral-500 dark:text-neutral-400">{pageNumber}</span>
            </div>
          {/if}

          {#if pageNumber === pageNumbers.length && showIndicator(pageNumber + 1)}
            <div class="pointer-events-none absolute {indicatorAfter} rounded bg-blue-500"></div>
          {/if}
        </div>
      {/each}
    {/if}
  </aside>
  {/if}

  <!-- Drag the edge to resize; double-click resets. Outside the scrolling
       part so it stays put while the thumbnails or headings scroll. -->
  {#if !grid}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    aria-label="Resize page sidebar"
    aria-valuenow={$pageSidebarWidth}
    aria-valuemin={PAGE_SIDEBAR_MIN_WIDTH}
    aria-valuemax={PAGE_SIDEBAR_MAX_WIDTH}
    use:tooltip={'Drag to resize · double-click to reset'}
    class="absolute -right-1 bottom-0 top-0 z-20 w-2 cursor-col-resize touch-none transition-colors
      hover:bg-blue-400/40 focus:bg-blue-400/40 focus:outline-none {resizing ? 'bg-blue-400/60' : ''}"
    onpointerdown={onResizePointerDown}
    onpointermove={onResizePointerMove}
    onpointerup={onResizePointerUp}
    onpointercancel={onResizePointerUp}
    ondblclick={() => pageSidebarWidth.set(PAGE_SIDEBAR_DEFAULT_WIDTH)}
    onkeydown={onResizeKeydown}
  ></div>
  {/if}
  </div>
{/if}

{#if menu}
  <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => (menu = null)} />
{/if}
