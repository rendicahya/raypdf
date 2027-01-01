<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { flip } from 'svelte/animate';
  import { editorStore, activeDocument } from '../stores/editor';
  import { clearCachedPdf } from '../lib/pdf/docCache';
  import { hasUnsavedWork } from '../lib/pdf/export';
  import { portal } from '../lib/utils/portal';
  import { modal } from '../lib/utils/modal';
  import { showAddDocumentsMessage } from '../stores/addDocuments';

  function selectDocument(id: string) {
    editorStore.setActiveDocument(id);
  }

  // ── Selecting several tabs ──────────────────────────────────────────────
  // Ctrl/⌘-click adds or removes a tab, Shift-click selects a run of them,
  // like browser tabs. Empty means just the active tab.
  let picked = $state<string[]>([]);
  let anchorId: string | null = null;

  /** The selected tabs in tab order, the active one always among them. */
  const selectedIds = $derived.by(() => {
    const docs = $editorStore.documents;
    const active = $activeDocument?.id;
    const ids = docs.filter((d) => picked.includes(d.id) || d.id === active).map((d) => d.id);
    return ids.length > 1 ? ids : [];
  });

  function onTabClick(e: MouseEvent, id: string) {
    const ids = $editorStore.documents.map((d) => d.id);
    if (e.shiftKey) {
      const from = ids.indexOf(anchorId ?? $activeDocument?.id ?? id);
      const to = ids.indexOf(id);
      picked = from === -1 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
      selectDocument(id);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const current = selectedIds.length > 0 ? selectedIds : [$activeDocument?.id ?? id];
      if (current.includes(id)) {
        if (current.length === 1) return;
        picked = current.filter((p) => p !== id);
        if (id === $activeDocument?.id) selectDocument(picked[0]);
      } else {
        picked = [...current, id];
        selectDocument(id);
      }
      anchorId = id;
      return;
    }
    picked = [];
    anchorId = id;
    selectDocument(id);
  }

  function onTabKeydown(e: KeyboardEvent, id: string) {
    // The × inside the tab takes its own keys.
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectDocument(id);
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      // Ctrl+Shift+←/→ moves the focused tab, keeping focus on it.
      e.preventDefault();
      const tab = e.currentTarget as HTMLElement;
      moveBy(id, e.key === 'ArrowLeft' ? -1 : 1);
      requestAnimationFrame(() => tab.focus());
    }
  }

  function indexOf(id: string) {
    return $editorStore.documents.findIndex((d) => d.id === id);
  }

  function moveBy(id: string, delta: number) {
    editorStore.moveDocument(id, indexOf(id) + delta);
  }

  // ── Drag to reorder ─────────────────────────────────────────────────────
  // Pointer-driven rather than HTML5 drag-and-drop, so the tabs reorder live
  // under the pointer like browser tabs. Window listeners rather than pointer
  // capture: reordering moves the tab's DOM node, which would drop a capture.
  const DRAG_THRESHOLD = 4;
  let tablistEl: HTMLDivElement;
  let draggingId: string | null = $state(null);
  let dragStartX = 0;
  let pressedId: string | null = null;
  // Where on the tab it was grabbed, so it stays under the pointer at the same spot.
  let grabOffset = 0;
  let lastPointerX = 0;
  // How far the dragged tab is shifted from its slot so it follows the pointer.
  let dragShift = $state(0);

  function tabEl(id: string) {
    return tablistEl.querySelector<HTMLElement>(`[data-tab-id="${id}"]`);
  }

  function onTabPointerDown(e: PointerEvent, id: string) {
    // A finger scrolls the strip instead; Move left / right in the menu still reorder.
    if (e.pointerType === 'touch') return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as Element).closest('button')) return;
    pressedId = id;
    dragStartX = e.clientX;
    grabOffset = e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left;
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  }

  // Positions are layout ones (offsetLeft, relative to the tab strip), not
  // on-screen ones: the slide animation shifts tabs with transforms, which
  // would make both the target slot and the shift flicker.
  function stripX(clientX: number) {
    return clientX - tablistEl.getBoundingClientRect().left + tablistEl.scrollLeft;
  }

  /** Shifts the dragged tab from its slot to under the pointer, kept within the strip. */
  function updateDragShift() {
    const el = draggingId ? tabEl(draggingId) : null;
    if (!el) return;
    const maxLeft = tablistEl.scrollWidth - el.offsetWidth;
    const left = Math.min(Math.max(stripX(lastPointerX) - grabOffset, 0), Math.max(maxLeft, 0));
    dragShift = left - el.offsetLeft;
  }

  async function onDragMove(e: PointerEvent) {
    if (!pressedId) return;
    if (!draggingId) {
      if (Math.abs(e.clientX - dragStartX) < DRAG_THRESHOLD) return;
      draggingId = pressedId;
      selectDocument(pressedId);
    }
    e.preventDefault();
    lastPointerX = e.clientX;

    const dragged = tabEl(draggingId);
    if (!dragged) return;
    // The tab takes a new slot once its center passes another tab's center.
    const center = stripX(e.clientX) - grabOffset + dragged.offsetWidth / 2;
    const others = Array.from(tablistEl.querySelectorAll<HTMLElement>('[data-tab-id]')).filter(
      (el) => el !== dragged,
    );
    const target = others.filter((el) => el.offsetLeft + el.offsetWidth / 2 < center).length;
    if (target !== indexOf(draggingId)) {
      editorStore.moveDocument(draggingId, target);
      // Wait for the tab to land in its new slot before measuring it.
      await tick();
    }
    updateDragShift();
  }

  function endDrag() {
    pressedId = null;
    draggingId = null;
    dragShift = 0;
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
  }

  onDestroy(endDrag);

  function removeDocument(id: string) {
    clearCachedPdf(id);
    editorStore.removeDocument(id);
  }

  // Closing a tab whose changes (anything placed, page edits, a merge) were
  // never saved/printed would silently throw them away, so confirm first.
  let pendingClose = $state<{ ids: string[]; label: string } | null>(null);
  const pendingUnsaved = $derived(pendingClose ? docsWithUnsavedWork(pendingClose.ids) : []);

  function docsWithUnsavedWork(ids: string[]) {
    return $editorStore.documents.filter((d) => ids.includes(d.id) && hasUnsavedWork(d));
  }

  /** Closes the given tabs, first confirming if any of them has unsaved work. */
  function requestClose(ids: string[], label: string) {
    if (ids.length === 0) return;
    if (docsWithUnsavedWork(ids).length > 0) {
      pendingClose = { ids, label };
    } else {
      ids.forEach(removeDocument);
    }
  }

  function confirmClose() {
    if (pendingClose) pendingClose.ids.forEach(removeDocument);
    pendingClose = null;
  }

  function cancelClose() {
    pendingClose = null;
  }

  function closeDocument(e: MouseEvent, id: string) {
    e.stopPropagation();
    const doc = $editorStore.documents.find((d) => d.id === id);
    requestClose([id], doc?.file.name ?? 'this document');
  }

  // Middle-click closes a tab, like a browser. The mousedown handler suppresses
  // the middle-button autoscroll cursor that would otherwise appear.
  function onTabMouseDown(e: MouseEvent) {
    if (e.button === 1) e.preventDefault();
  }

  function onTabAuxClick(e: MouseEvent, id: string) {
    if (e.button === 1) closeDocument(e, id);
  }

  // ── Right-click context menu ────────────────────────────────────────────
  let menu: { x: number; y: number; docId: string } | null = $state(null);
  let menuEl: HTMLDivElement | null = $state(null);

  const menuDoc = $derived(
    menu ? ($editorStore.documents.find((d) => d.id === menu!.docId) ?? null) : null,
  );
  const otherIds = $derived(
    menu ? $editorStore.documents.filter((d) => d.id !== menu!.docId).map((d) => d.id) : [],
  );
  const rightIds = $derived.by(() => {
    if (!menu) return [];
    const idx = $editorStore.documents.findIndex((d) => d.id === menu!.docId);
    return idx === -1 ? [] : $editorStore.documents.slice(idx + 1).map((d) => d.id);
  });

  /** The tabs the menu acts on: the selection when it was opened on one of them, otherwise just its own tab. */
  const menuIds = $derived.by(() => {
    const docId = menu ? menu!.docId : null;
    if (!docId) return [];
    return selectedIds.includes(docId) ? selectedIds : [docId];
  });
  const allIds = $derived($editorStore.documents.map((d) => d.id));

  function openMenu(e: MouseEvent, id: string) {
    e.preventDefault();
    // Right-clicking outside the selection drops it, as browsers do.
    if (!selectedIds.includes(id)) picked = [];
    menu = { x: e.clientX, y: e.clientY, docId: id };
  }

  let merging = $state(false);

  async function mergeTabs(ids: string[]) {
    if (merging || ids.length < 2) return;
    merging = true;
    try {
      const mergedId = await editorStore.mergeDocuments(ids);
      if (mergedId) {
        ids.forEach(clearCachedPdf);
        picked = [];
        anchorId = mergedId;
      }
    } catch (e) {
      showAddDocumentsMessage(e instanceof Error ? `Couldn't merge the tabs: ${e.message}` : "Couldn't merge the tabs.");
    } finally {
      merging = false;
    }
  }

  function closeMenu() {
    menu = null;
  }

  // Nudge the menu back inside the viewport once its real size is known.
  $effect(() => {
    if (!menu || !menuEl) return;
    const rect = menuEl.getBoundingClientRect();
    const pad = 8;
    let x = menu.x;
    let y = menu.y;
    if (x + rect.width > window.innerWidth - pad) x = window.innerWidth - rect.width - pad;
    if (y + rect.height > window.innerHeight - pad) y = window.innerHeight - rect.height - pad;
    if (x !== menu.x || y !== menu.y) menu = { ...menu, x: Math.max(pad, x), y: Math.max(pad, y) };
  });

  // Dismiss on outside interaction. Deferred so the opening right-click doesn't
  // immediately close it.
  $effect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuEl && !menuEl.contains(e.target as Node)) closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    const timer = setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('resize', closeMenu);
      window.addEventListener('scroll', closeMenu, true);
    });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
    };
  });

  function runMenuAction(fn: () => void) {
    fn();
    closeMenu();
  }

  // A name too long for its tab is cut in the middle, not at the end, which is
  // where "contract_2026_v2" and "contract_2026_final" differ. ".pdf" is left
  // out, since every tab has it; the tooltip shows the whole name.
  const NAME_TAIL = 6;
  const SHORT_NAME = 14;

  function tabName(fileName: string): { start: string; end: string } {
    const name = Array.from(fileName.replace(/\.pdf$/i, '') || fileName);
    if (name.length <= SHORT_NAME) return { start: name.join(''), end: '' };
    return { start: name.slice(0, -NAME_TAIL).join(''), end: name.slice(-NAME_TAIL).join('') };
  }

  const ACTIVE_TAB_CLASS =
    'border-neutral-200 bg-neutral-100 text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100';
  const INACTIVE_TAB_CLASS =
    'border-neutral-200 text-neutral-500 hover:bg-neutral-100/60 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800/60';
  const PICKED_TAB_CLASS =
    'border-neutral-200 bg-blue-50 text-blue-800 hover:bg-blue-100/70 dark:border-neutral-800 dark:bg-blue-950/40 dark:text-blue-200 dark:hover:bg-blue-900/40';
  const MENU_ITEM_CLASS =
    'flex w-full items-center px-3 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-100 disabled:pointer-events-none disabled:opacity-40 dark:text-neutral-200 dark:hover:bg-neutral-800';
</script>

<div
  bind:this={tablistEl}
  role="tablist"
  aria-label="Open documents"
  class="relative flex shrink-0 items-end gap-0.5 self-stretch"
  class:cursor-grabbing={draggingId !== null}
>
  {#each $editorStore.documents as doc (doc.id)}
    {@const isActive = doc.id === $activeDocument?.id}
    {@const isDragging = doc.id === draggingId}
    {@const isPicked = selectedIds.includes(doc.id)}
    {@const unsaved = hasUnsavedWork(doc)}
    {@const name = tabName(doc.file.name)}
    <div
      animate:flip={{ duration: isDragging ? 0 : 150 }}
      data-tab-id={doc.id}
      role="tab"
      tabindex="0"
      aria-selected={isActive || isPicked}
      aria-label="{doc.file.name}{unsaved ? ', unsaved changes' : ''}"
      title="{doc.file.name}{unsaved ? '\nUnsaved changes' : ''}{$editorStore.documents.length > 1
        ? '\nDrag to reorder, Ctrl+click or Shift+click to select several'
        : ''}"
      class="group flex min-w-20 touch:min-w-28 max-w-[10rem] shrink-0 cursor-pointer touch-pan-x select-none items-center gap-1.5
        rounded-t-lg border border-b-0 px-3 py-1.5 text-xs transition-colors
        {isActive ? ACTIVE_TAB_CLASS : isPicked ? PICKED_TAB_CLASS : INACTIVE_TAB_CLASS}
        {isPicked ? 'shadow-[inset_0_2px_0_0_rgb(59_130_246)]' : ''}
        {isDragging ? 'relative z-10 cursor-grabbing shadow-md' : ''}"
      style:transform={isDragging ? `translateX(${dragShift}px)` : null}
      onpointerdown={(e) => onTabPointerDown(e, doc.id)}
      onclick={(e) => onTabClick(e, doc.id)}
      onkeydown={(e) => onTabKeydown(e, doc.id)}
      oncontextmenu={(e) => openMenu(e, doc.id)}
      onmousedown={onTabMouseDown}
      onauxclick={(e) => onTabAuxClick(e, doc.id)}
    >
      {#if unsaved}
        <span data-unsaved class="h-2 w-2 shrink-0 rounded-full bg-blue-500"></span>
      {/if}
      <span class="flex min-w-0 flex-1 whitespace-pre"
        ><span class="truncate">{name.start}</span><span class="shrink-0">{name.end}</span></span
      >
      <button
        type="button"
        aria-label="Close {doc.file.name}"
        class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-sm leading-none
          text-neutral-500 dark:text-neutral-400 opacity-0 touch:opacity-100 transition-opacity hover:bg-red-100 hover:text-red-600
          focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-red-950/50"
        onclick={(e) => closeDocument(e, doc.id)}
      >
        ×
      </button>
    </div>
  {/each}
</div>

{#if menu && menuDoc}
  <div
    bind:this={menuEl}
    use:portal
    class="fixed z-[100] min-w-[11rem] overflow-hidden rounded-lg border border-neutral-200 bg-white py-1
      shadow-lg dark:border-neutral-800 dark:bg-neutral-900"
    style="left: {menu.x}px; top: {menu.y}px;"
    role="menu"
    aria-label="Tab actions for {menuDoc.file.name}"
  >
    {#if menuIds.length > 1}
      <button
        type="button"
        role="menuitem"
        class={MENU_ITEM_CLASS}
        disabled={merging}
        onclick={() => runMenuAction(() => mergeTabs(menuIds))}
      >
        Merge {menuIds.length} tabs into one
      </button>
    {:else}
      <button
        type="button"
        role="menuitem"
        class={MENU_ITEM_CLASS}
        disabled={merging || allIds.length < 2}
        onclick={() => runMenuAction(() => mergeTabs(allIds))}
      >
        Merge all tabs into one
      </button>
    {/if}
    <div role="separator" class="my-1 border-t border-neutral-200 dark:border-neutral-800"></div>
    <button
      type="button"
      role="menuitem"
      class={MENU_ITEM_CLASS}
      disabled={indexOf(menu.docId) <= 0}
      onclick={() => runMenuAction(() => moveBy(menu!.docId, -1))}
    >
      Move left
    </button>
    <button
      type="button"
      role="menuitem"
      class={MENU_ITEM_CLASS}
      disabled={rightIds.length === 0}
      onclick={() => runMenuAction(() => moveBy(menu!.docId, 1))}
    >
      Move right
    </button>
    <div role="separator" class="my-1 border-t border-neutral-200 dark:border-neutral-800"></div>
    <button
      type="button"
      role="menuitem"
      class={MENU_ITEM_CLASS}
      onclick={() =>
        runMenuAction(() =>
          menuIds.length > 1
            ? requestClose(menuIds, 'the selected tabs')
            : requestClose([menu!.docId], menuDoc!.file.name),
        )}
    >
      {menuIds.length > 1 ? `Close ${menuIds.length} tabs` : 'Close'}
    </button>
    <button
      type="button"
      role="menuitem"
      class={MENU_ITEM_CLASS}
      disabled={otherIds.length === 0}
      onclick={() => runMenuAction(() => requestClose(otherIds, 'the other tabs'))}
    >
      Close others
    </button>
    <button
      type="button"
      role="menuitem"
      class={MENU_ITEM_CLASS}
      disabled={rightIds.length === 0}
      onclick={() => runMenuAction(() => requestClose(rightIds, 'the tabs to the right'))}
    >
      Close tabs to the right
    </button>
  </div>
{/if}

{#if pendingClose}
  <div use:portal class="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4">
    <div
      class="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-5 shadow-xl
        dark:border-neutral-800 dark:bg-neutral-900"
      use:modal={cancelClose}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="close-tab-title"
    >
      <h2 id="close-tab-title" class="text-base font-semibold text-neutral-800 dark:text-neutral-100">
        {pendingUnsaved.length === 1
          ? "This document hasn't been saved"
          : `${pendingUnsaved.length} documents haven't been saved`}
      </h2>
      <p class="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
        {#if pendingUnsaved.length === 1}
          "{pendingUnsaved[0].file.name}" has changes that haven't been saved or printed yet. Closing
          {pendingClose.ids.length === 1 ? 'this tab' : 'these tabs'} will discard them. Are you sure you
          want to continue?
        {:else}
          {pendingUnsaved.length} of the tabs you're closing have changes that haven't been saved or
          printed yet. Closing them will discard those changes. Are you sure you want to continue?
        {/if}
      </p>
      <div class="mt-5 flex justify-end gap-2">
        <button
          type="button"
          data-autofocus
          class="rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100
            dark:text-neutral-300 dark:hover:bg-neutral-800"
          onclick={cancelClose}
        >
          Cancel
        </button>
        <button
          type="button"
          class="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
          onclick={confirmClose}
        >
          {pendingClose.ids.length === 1 ? 'Close Tab' : 'Close Tabs'}
        </button>
      </div>
    </div>
  </div>
{/if}
