<script lang="ts">
  // The sidebar's headings view: the document's bookmarks, or the headings
  // found in its text (lib/pdf/headings.ts). A click scrolls to the heading,
  // and the one being read is marked.
  import { onDestroy } from 'svelte';
  import { activeDocument } from '../stores/editor';
  import { scrollToPlace } from '../stores/pageScroll';
  import { closePageDrawer } from '../stores/layout';
  import { headingOffsets, readHeadings, type Heading, type PageLinesCache } from '../lib/pdf/headings';
  import type { PdfDocument } from '../lib/pdf/loader';
  import { tooltip } from '../lib/utils/tooltip';

  interface Props {
    pdfDoc: PdfDocument;
    pageKeys: string[];
    /** The view's rotation, on top of the pages' own. */
    rotation: number;
  }

  let { pdfDoc, pageKeys, rotation }: Props = $props();

  // Null until read. The old list stays while an edited file is read again.
  let headings: Heading[] | null = $state.raw(null);
  let offsets: number[] = $state.raw([]);
  let progress: { page: number; pages: number } | null = $state(null);
  let failed = $state(false);
  let folded: Set<string> = $state.raw(new Set());

  const cache: PageLinesCache = new Map();

  $effect(() => {
    const doc = pdfDoc;
    const keys = pageKeys;
    const reading = new AbortController();
    const { signal } = reading;
    failed = false;
    readHeadings(doc, {
      pageKeys: keys,
      cache,
      signal,
      onProgress: (page, pages) => {
        if (!signal.aborted) progress = { page, pages };
      },
    })
      .then((list) => {
        if (signal.aborted) return;
        // Later reads (after a page edit) keep what the user folded.
        if (headings === null) folded = new Set(list.filter((h) => h.folded).map((h) => h.id));
        headings = list;
      })
      .catch(() => {
        if (!signal.aborted) failed = true;
      });
    return () => reading.abort();
  });

  $effect(() => {
    const doc = pdfDoc;
    const list = headings;
    const turn = rotation;
    if (!list) return;
    let cancelled = false;
    headingOffsets(doc, list, turn)
      .then((result) => {
        if (!cancelled) offsets = result;
      })
      // A page edit under way: the list for the new file follows.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  });

  // Folding: a heading is hidden while any heading it's under is folded.
  const list: Heading[] = $derived(headings ?? []);
  const hasUnder = $derived(list.map((h, i) => i + 1 < list.length && list[i + 1].level > h.level));
  const foldable = $derived(hasUnder.some(Boolean));
  const shown = $derived.by(() => {
    const result: number[] = [];
    let foldedLevel = Infinity;
    list.forEach((h, i) => {
      if (h.level > foldedLevel) return;
      foldedLevel = folded.has(h.id) ? h.level : Infinity;
      result.push(i);
    });
    return result;
  });

  function toggleFold(id: string) {
    const next = new Set(folded);
    if (!next.delete(id)) next.add(id);
    folded = next;
  }

  // One button for all of them: unfolds while anything is folded, folds otherwise.
  const anyFolded = $derived(list.some((h, i) => hasUnder[i] && folded.has(h.id)));
  const foldAllLabel = $derived(anyFolded ? 'Expand all headings' : 'Collapse all headings');

  function toggleFoldAll() {
    folded = new Set(anyFolded ? [] : list.filter((_, i) => hasUnder[i]).map((h) => h.id));
  }

  // The heading being read: the last one above a line a quarter down the view.
  let current: number | null = $state(null);
  const activePage = $derived($activeDocument?.pageNumber ?? 1);
  const container = () => document.querySelector<HTMLElement>('[data-pdf-scroll-container]');

  // A clicked heading stays marked until the user scrolls on: near the end of
  // the document it can't be scrolled up to the line. `restedAt` is where the
  // view stopped after the click (null while it's still on its way).
  let picked = false;
  let restedAt: number | null = null;
  let restFrame = 0;

  function placeInView(): { page: number; y: number } {
    const el = container();
    if (el) {
      const line = el.getBoundingClientRect().top + el.clientHeight * 0.25;
      let place: { page: number; y: number } | null = null;
      for (const slot of el.querySelectorAll<HTMLElement>('[data-page-slot]')) {
        const rect = slot.getBoundingClientRect();
        if (rect.top > line) break;
        place = { page: Number(slot.dataset.pageSlot), y: (line - rect.top) / rect.height };
      }
      if (place) return place;
    }
    // The pages aren't laid out yet.
    return { page: activePage, y: 0 };
  }

  function updateCurrent() {
    if (picked) return;
    const place = placeInView();
    let best: number | null = null;
    let bestAt = -1;
    list.forEach((h, i) => {
      if (h.page === null) return;
      const at = h.page + (offsets[i] ?? 0) * 0.999;
      if (at >= bestAt && (h.page < place.page || (h.page === place.page && (offsets[i] ?? 0) <= place.y))) {
        best = i;
        bestAt = at;
      }
    });
    current = best;
  }

  $effect(() => {
    void headings;
    void offsets;
    void activePage;
    updateCurrent();
  });

  let frame = 0;
  function onScroll() {
    if (picked) {
      const top = container()?.scrollTop ?? 0;
      if (restedAt === null || Math.abs(top - restedAt) < 1) return;
      picked = false;
    }
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(updateCurrent);
  }

  $effect(() => {
    const el = container();
    el?.addEventListener('scroll', onScroll, { passive: true });
    return () => el?.removeEventListener('scroll', onScroll);
  });

  onDestroy(() => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(restFrame);
  });

  function open(index: number) {
    const heading = headings?.[index];
    if (!heading) return;
    if (heading.page === null) {
      toggleFold(heading.id);
      return;
    }
    current = index;
    picked = true;
    restedAt = null;
    scrollToPlace({ page: heading.page, y: offsets[index] ?? 0 });
    closePageDrawer();
    cancelAnimationFrame(restFrame);
    restFrame = requestAnimationFrame(() => {
      restedAt = container()?.scrollTop ?? 0;
    });
  }

  // Under a folded heading, the mark goes to the folded one.
  const marked = $derived.by(() => {
    const at = current;
    return at === null ? null : (shown.findLast((i) => i <= at) ?? null);
  });

  let listEl: HTMLElement | null = $state(null);
  $effect(() => {
    if (marked === null) return;
    listEl?.querySelector(`[data-heading="${marked}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  const INDENT = 12;
  const MAX_INDENTS = 5;
</script>

{#if failed}
  <p class="p-3 text-xs text-red-600 dark:text-red-400">The headings couldn't be read.</p>
{:else if headings === null}
  <p class="p-3 text-xs text-neutral-500 dark:text-neutral-400" role="status">
    Looking for headings…{#if progress && progress.pages > 1}
      <span class="block tabular-nums">Page {progress.page} of {progress.pages}</span>
    {/if}
  </p>
{:else if headings.length === 0}
  <p class="p-3 text-xs text-neutral-500 dark:text-neutral-400">No headings found in this document.</p>
{:else}
  {#if foldable}
    <div
      class="sticky top-0 z-10 flex h-8 items-center justify-between bg-neutral-50 pl-3 pr-2 text-[11px]
        text-neutral-500 dark:bg-neutral-900 dark:text-neutral-400"
    >
      <span>{list.length} headings</span>
      <button
        type="button"
        aria-label={foldAllLabel}
        use:tooltip={foldAllLabel}
        class="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-neutral-200/70
          hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
        onclick={toggleFoldAll}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3.5 w-3.5" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d={anyFolded ? 'm7 9 5-5 5 5M7 15l5 5 5-5' : 'm7 4 5 5 5-5M7 20l5-5 5 5'}
          />
        </svg>
      </button>
    </div>
  {/if}
  <nav aria-label="Headings" class="p-1.5" bind:this={listEl}>
    <ul>
      {#each shown as index (headings[index].id)}
        {@const heading = headings[index]}
        {@const isFolded = folded.has(heading.id)}
        <li
          data-heading={index}
          class="flex scroll-mt-8 items-start rounded-md transition-colors {index === marked
            ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200'
            : 'text-neutral-700 hover:bg-neutral-200/70 dark:text-neutral-300 dark:hover:bg-neutral-800'}"
          style:padding-left="{Math.min(heading.level - 1, MAX_INDENTS) * INDENT}px"
        >
          {#if hasUnder[index]}
            <button
              type="button"
              aria-label={isFolded ? `Unfold ${heading.title}` : `Fold ${heading.title}`}
              aria-expanded={!isFolded}
              class="flex h-7 w-5 shrink-0 items-center justify-center text-neutral-500 hover:text-neutral-700
                dark:text-neutral-400 dark:hover:text-neutral-200"
              onclick={() => toggleFold(heading.id)}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                class="h-3 w-3 transition-transform"
                class:rotate-90={!isFolded}
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6" />
              </svg>
            </button>
          {:else}
            <span class="shrink-0 {foldable ? 'w-5' : 'w-1.5'}"></span>
          {/if}
          <button
            type="button"
            aria-current={index === marked ? 'location' : undefined}
            class="flex min-w-0 flex-1 items-start gap-2 py-1.5 pr-1.5 text-left text-xs leading-4"
            onclick={() => open(index)}
          >
            <span class="line-clamp-3 min-w-0 flex-1 break-words {heading.level === 1 ? 'font-medium' : ''}">
              {heading.title}
            </span>
            {#if heading.page !== null}
              <span class="shrink-0 text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">{heading.page}</span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  </nav>
{/if}
