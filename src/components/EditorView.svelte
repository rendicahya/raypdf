<script lang="ts">
  // The editor, loaded by App only once documents are open, so the front page
  // doesn't download the editor's code (and the libraries it pulls in).
  import PDFPages from './PDFPages.svelte';
  import ToolPanel from './ToolPanel.svelte';
  import PageSidebar from './PageSidebar.svelte';
  import FloatingControls from './FloatingControls.svelte';
  import Toolbar from './Toolbar.svelte';
  import SearchBar from './SearchBar.svelte';
  import OcrStatus from './OcrStatus.svelte';
  import PageEditStatus from './PageEditStatus.svelte';
  import { pageEditPending } from '../stores/pageEdits';
  import MarkdownExport from './MarkdownExport.svelte';
  import { markdownExport } from '../stores/markdownExport';
  import { search, openSearch, closeSearch } from '../stores/search';
  import { editorStore, activeDocument, DEFAULT_RENDER_SCALE } from '../stores/editor';
  import { pageSidebarOpen, pageSidebarWidth, togglePageSidebar, pageGridOpen, pageGridSize, PAGE_GRID_DEFAULT_SIZE, stepPageGridSize, narrowScreen, phoneScreen, sheetPanel, shortScreen } from '../stores/layout';
  import { activeTool, turnOffTools } from '../stores/tools';
  import { ocrAreaMode, stopAreaSelection } from '../stores/ocr';
  import { activePanelTool, imagePropertiesId, shownPanelTool, toolPanelOpen, TOOL_PANEL_WIDTH } from '../stores/toolPanel';
  import { tooltip } from '../lib/utils/tooltip';
  import { selectedText, selectionInTextLayer } from '../lib/pdf/selectionText';
  import { trackAltKey } from '../stores/objectSelectTool';
  import { hasUnsavedWork } from '../lib/pdf/export';

  // Holding Alt turns the pointer over the pages into a crosshair (PDFViewer).
  $effect(() => trackAltKey());

  // Refreshing, closing, or leaving the page drops every open document, so the
  // browser asks first while any of them has unsaved work. Only listened for
  // then, since the listener alone keeps a page out of the back/forward cache.
  const unsavedWork = $derived($editorStore.documents.some(hasUnsavedWork));
  $effect(() => {
    if (!unsavedWork) return;
    const askFirst = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // older browsers only ask when this is set
    };
    window.addEventListener('beforeunload', askFirst);
    return () => window.removeEventListener('beforeunload', askFirst);
  });

  // Ctrl+C on a page's text: one line per paragraph, not per line of the page.
  function onCopy(e: ClipboardEvent) {
    const selection = window.getSelection();
    if (!e.clipboardData || !selectionInTextLayer(selection)) return;
    const text = selectedText(selection);
    if (!text) return;
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
  }

  const sidebarShortcutLabel = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘B' : 'Ctrl+B';

  const active = $derived($activeDocument);

  // The bottom toolbar is centred on the whole area right of the page
  // sidebar, tool panel included, so opening or closing the panel doesn't
  // move it. Only when the panel is open and the toolbar is too wide to stay
  // centred without running into it does it slide left, just enough.
  // On a phone or an upright tablet neither takes width from it: the sidebar
  // lies over the pages, and the panel is a sheet that the toolbar sits above
  // (on a phone it makes room for the panel, back once that's closed).
  const TOOLBAR_GUTTER = $derived($phoneScreen ? 8 : 16);
  let sheetHeight = $state(0);
  const sheetShown = $derived($sheetPanel && $shownPanelTool !== null);
  const toolbarHidden = $derived($shownPanelTool !== null && ($phoneScreen || $shortScreen));
  let editorAreaWidth = $state(0);
  let toolbarWidth = $state(0);
  // Grows when the toolbar stacks, since it doesn't fit in one row, or shows the tools' names.
  let toolbarHeight = $state(0);
  const ONE_ROW_HEIGHT = 56;
  const toolbarAreaLeft = $derived($pageSidebarOpen && !$narrowScreen ? $pageSidebarWidth : 0);
  const toolbarAreaRight = $derived(editorAreaWidth - ($shownPanelTool && !$sheetPanel ? TOOL_PANEL_WIDTH : 0));
  const toolbarMaxWidth = $derived(Math.max(0, toolbarAreaRight - toolbarAreaLeft - 2 * TOOLBAR_GUTTER));
  const toolbarLeft = $derived(
    Math.max(
      toolbarAreaLeft + TOOLBAR_GUTTER,
      Math.min(
        (toolbarAreaLeft + editorAreaWidth - toolbarWidth) / 2,
        toolbarAreaRight - TOOLBAR_GUTTER - toolbarWidth,
      ),
    ),
  );

  // Escape backs out of whichever click-driven canvas mode is active, in this order.
  const escapable: { isOn: () => boolean; turnOff: () => void }[] = [
    { isOn: () => $activeTool !== null, turnOff: () => turnOffTools() },
    { isOn: () => !!$imagePropertiesId, turnOff: () => imagePropertiesId.set(null) },
    { isOn: () => $ocrAreaMode, turnOff: stopAreaSelection },
    { isOn: () => $search.open, turnOff: closeSearch },
    { isOn: () => $pageGridOpen, turnOff: () => pageGridOpen.set(false) },
  ];

  // The page grid has no page column to use a tool on, so opening it turns
  // the tools off (and closes the search, whose matches are boxed on pages).
  $effect(() => {
    if (!$pageGridOpen) return;
    turnOffTools();
    imagePropertiesId.set(null);
    stopAreaSelection();
    closeSearch();
  });

  // Editor keyboard shortcuts. All but Ctrl+F and zoom bail out while a form
  // control has focus, so native input/select behavior (e.g. arrow keys
  // inside the page dropdown) is never overridden.
  //  - Ctrl/Cmd+B: toggle the page sidebar (VS Code convention).
  //  - Ctrl/Cmd+Z: undo. Ctrl/Cmd+Shift+Z (or Ctrl+Y): redo.
  //  - Left/Right: previous/next page.
  //  - Ctrl/Cmd+Left/Right: previous/next document.
  //  - Ctrl/Cmd+P (ExportButton): print the edited PDF.
  function onGlobalKeydown(e: KeyboardEvent) {
    // Ctrl/Cmd+F: find in the document instead of the browser's own find,
    // which can't see text drawn on the PDF canvas. Works from any field.
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openSearch();
      return;
    }

    // Ctrl/Cmd with +, -, or 0 zooms the document instead of the browser
    // (as Ctrl+wheel does in PDFPages).
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ['=', '+', '-', '0'].includes(e.key)) {
      e.preventDefault();
      // In the page grid they size the thumbnails instead.
      if ($pageGridOpen) {
        if (e.key === '0') pageGridSize.set(PAGE_GRID_DEFAULT_SIZE);
        else stepPageGridSize(e.key === '-' ? -1 : 1);
      } else if (e.key === '-') editorStore.zoomOut();
      else if (e.key === '0') editorStore.setRenderScale(DEFAULT_RENDER_SCALE);
      else editorStore.zoomIn();
      return;
    }

    const target = e.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

    const mod = e.ctrlKey || e.metaKey;

    // While actually typing into a text box, PDFViewer's own Escape handler
    // on the textarea runs first and stops this event from ever reaching
    // here (it commits the text rather than just dropping the mode): this
    // only fires for "mode is on but nothing's being edited right now".
    if (e.key === 'Escape' && !mod && !e.shiftKey && !e.altKey) {
      const mode = escapable.find((m) => m.isOn());
      if (mode) {
        e.preventDefault();
        mode.turnOff();
        return;
      }
    }

    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      togglePageSidebar();
      return;
    }

    if (mod && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) editorStore.redo();
      else editorStore.undo();
      return;
    }

    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      editorStore.redo();
      return;
    }

    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (mod) {
        if (e.key === 'ArrowLeft') editorStore.prevDocument();
        else editorStore.nextDocument();
      } else {
        if (e.key === 'ArrowLeft') editorStore.prevPage();
        else editorStore.nextPage();
      }
    }
  }
</script>

<svelte:window onkeydown={onGlobalKeydown} oncopy={onCopy} />

{#if $markdownExport}
  <MarkdownExport initialPages={$markdownExport.pages} />
{/if}

{#if active}
  <Toolbar />
  {#if $pageGridOpen}
    <div class="relative flex flex-1 overflow-hidden" class:cursor-progress={$pageEditPending}>
      <PageSidebar grid />
      <PageEditStatus />
    </div>
  {:else}
  <div
    class="relative flex flex-1 overflow-hidden {$sheetPanel ? 'flex-col' : ''}"
    class:cursor-progress={$pageEditPending}
    bind:clientWidth={editorAreaWidth}
  >
    {#if $narrowScreen && $pageSidebarOpen}
      <button
        type="button"
        tabindex="-1"
        aria-label="Close page panel"
        class="absolute inset-0 z-[67] bg-black/30"
        onclick={togglePageSidebar}
      ></button>
    {/if}
    <PageSidebar />
    <button
      type="button"
      aria-label={$pageSidebarOpen ? 'Hide page panel' : 'Show page panel'}
      title={`${$pageSidebarOpen ? 'Hide page panel' : 'Show page panel'} (${sidebarShortcutLabel})`}
      class="absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded-r-md
        {$narrowScreen ? 'z-[68] h-14 w-6' : 'z-20 h-10 w-4'} border border-l-0 border-neutral-200 bg-white text-neutral-500 shadow-sm transition-[left]
        hover:bg-neutral-100 hover:text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900
        dark:text-neutral-400 dark:hover:bg-neutral-800"
      style:left={$pageSidebarOpen
        ? $narrowScreen
          ? `min(${$pageSidebarWidth}px, 80vw)`
          : `${$pageSidebarWidth}px`
        : '0'}
      onclick={togglePageSidebar}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class="h-3.5 w-3.5 transition-transform"
        class:rotate-180={!$pageSidebarOpen}
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="M15 6l-6 6 6 6" />
      </svg>
    </button>
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <SearchBar />
      <OcrStatus />
      <PageEditStatus />
      <!-- A taller toolbar covers more, so there's room to scroll the last page clear of it. -->
      <div
        class="flex-1 overflow-auto px-6 py-8 max-sm:px-2 max-sm:pt-3"
        style:padding-bottom={toolbarHeight > ONE_ROW_HEIGHT ? `${32 + toolbarHeight - ONE_ROW_HEIGHT}px` : null}
        data-pdf-scroll-container
      >
        {#key active.id}
          <PDFPages />
        {/key}
      </div>
    </div>
    <!-- The active tool's options (stores/toolPanel.ts). -->
    {#if $shownPanelTool}
      <aside
        data-tool-panel
        class="flex shrink-0 flex-col border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950
          {$sheetPanel
          ? 'z-[66] max-h-[45%] rounded-t-2xl border-t shadow-[0_-4px_16px_rgb(0_0_0/0.08)]'
          : 'border-l'}"
        style:width={$sheetPanel ? null : `${TOOL_PANEL_WIDTH}px`}
        bind:offsetHeight={sheetHeight}
      >
        <div class="flex-1 overflow-y-auto p-4">
          <ToolPanel tool={$shownPanelTool} />
        </div>
      </aside>
    {/if}
    {#if !$sheetPanel && $activePanelTool && $activePanelTool !== 'signature' && $activePanelTool !== 'pageNumbers' && $activePanelTool !== 'watermark' && $activePanelTool !== 'image'}
      <button
        type="button"
        aria-label={$toolPanelOpen ? 'Hide tool options' : 'Show tool options'}
        use:tooltip={$toolPanelOpen ? 'Hide tool options' : 'Show tool options'}
        class="absolute top-1/2 z-20 flex h-10 w-4 -translate-y-1/2 items-center justify-center rounded-l-md
          border border-r-0 border-neutral-200 bg-white text-neutral-500 shadow-sm hover:bg-neutral-100
          hover:text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400
          dark:hover:bg-neutral-800"
        style:right={$toolPanelOpen ? `${TOOL_PANEL_WIDTH}px` : '0'}
        onclick={() => toolPanelOpen.update((open) => !open)}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="h-3.5 w-3.5 transition-transform"
          class:rotate-180={!$toolPanelOpen}
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 6l6 6-6 6" />
        </svg>
      </button>
    {/if}
    <!-- Positioned by toolbarLeft (see the script): it doesn't move when the tool panel opens.
         z-[65]: above the page overlays of Screenshot, Crop, and Recognize text in an area
         (z-[60]), so the other tools stay clickable while one of them is on. -->
    <div
      class="pointer-events-none absolute z-[65] flex w-max flex-col items-center gap-2"
      style:bottom="{(sheetShown ? sheetHeight : 0) + ($phoneScreen ? 8 : 16)}px"
      style:left="{toolbarLeft}px"
      style:max-width="{toolbarMaxWidth}px"
      bind:offsetWidth={toolbarWidth}
    >
      {#if $sheetPanel && $activePanelTool && !sheetShown}
        <button
          type="button"
          class="pointer-events-auto rounded-full border border-neutral-200 bg-white px-4 py-1.5 text-xs font-medium
            text-neutral-700 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
          onclick={() => toolPanelOpen.set(true)}
        >
          Show tool options
        </button>
      {/if}
      <FloatingControls
        maxWidth={toolbarMaxWidth}
        bind:height={toolbarHeight}
        barHidden={toolbarHidden}
      />
    </div>
  </div>
  {/if}
{/if}
