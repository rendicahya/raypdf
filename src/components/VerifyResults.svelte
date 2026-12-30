<script lang="ts">
  import { untrack } from 'svelte';
  import { loadEditablePdf } from '../lib/pdf/loadEditable';
  import { extractVerificationRecord, knownTags, type VerificationRecord } from '../lib/pdf/verification';
  import { findSignatureMarks, type SignatureMark } from '../lib/pdf/signatureMarks';
  import { documentTag } from '../lib/watermark/invisible';
  import { getCachedPdf, isLockedPdf } from '../lib/pdf/docCache';
  import UnlockPdf from './UnlockPdf.svelte';

  interface Props {
    documents: { id: string; file: File }[];
  }

  let { documents }: Props = $props();

  type Result =
    | { status: 'checking' }
    | { status: 'found'; record: VerificationRecord }
    | { status: 'not-found' }
    | { status: 'locked' }
    | { status: 'error'; message: string };

  // Keyed by document id, so PDFs added while this view is open (e.g. dropped
  // onto the page) get checked too, and each file is only read once (again
  // once a locked one is unlocked, which replaces its file).
  let results: Record<string, Result> = $state({});
  const checkedFiles = new Map<string, File>();

  // The invisible watermarks in each document's signatures. Read after the
  // record, a page at a time, as a long document can take a while.
  type MarkCheck =
    | { status: 'checking'; page: number; total: number }
    | { status: 'done'; marks: SignatureMark[] }
    | { status: 'failed' };
  let markChecks: Record<string, MarkCheck> = $state({});

  $effect(() => {
    for (const doc of documents) {
      if (untrack(() => results[doc.id]) && checkedFiles.get(doc.id) === doc.file) continue;
      checkedFiles.set(doc.id, doc.file);
      results[doc.id] = { status: 'checking' };
      delete markChecks[doc.id];
      check(doc.id, doc.file);
    }
  });

  async function check(id: string, file: File) {
    if (await isLockedPdf(id, file)) {
      results[id] = { status: 'locked' };
      return;
    }
    try {
      const bytes = await file.arrayBuffer();
      // updateMetadata: false — this is a read-only check, no reason to let
      // pdf-lib touch the ModDate/Producer fields of the file we're inspecting.
      const pdfDoc = await loadEditablePdf(bytes, { updateMetadata: false });
      const record = extractVerificationRecord(pdfDoc);
      results[id] = record ? { status: 'found', record } : { status: 'not-found' };
    } catch (e) {
      results[id] = {
        status: 'error',
        message: e instanceof Error ? e.message : 'Could not read this file as a PDF.',
      };
      return;
    }
    await checkMarks(id, file);
  }

  async function checkMarks(id: string, file: File) {
    const show = (check: MarkCheck) => {
      if (checkedFiles.get(id) === file) markChecks[id] = check;
    };
    try {
      const pdf = await getCachedPdf(id, file);
      const marks = await findSignatureMarks(pdf, (page, total) => show({ status: 'checking', page, total }));
      show({ status: 'done', marks });
    } catch {
      show({ status: 'failed' });
    }
  }

  /** Where a signature comes from, going by the document's record. */
  function originOf(mark: SignatureMark, record: VerificationRecord | null): 'this' | 'earlier' | 'other' | 'unknown' {
    if (!record) return 'unknown';
    if (mark.documentTag === documentTag(record.documentId)) return 'this';
    return knownTags(record).includes(mark.documentTag) ? 'earlier' : 'other';
  }

  const ORIGIN_TEXT = {
    this: 'Made for this document',
    earlier: 'Made for an earlier save of this document, or one combined into it',
    other: 'Made for another document',
    unknown: 'Made with RayPDF',
  };

  function hasForeignSignature(id: string, record: VerificationRecord): boolean {
    const check = markChecks[id];
    return check?.status === 'done' && check.marks.some((mark) => originOf(mark, record) === 'other');
  }

  const pageList = (pages: number[]) =>
    pages.length === 1
      ? `Page ${pages[0]}`
      : pages.length > 6
        ? `${pages.length} pages, from page ${pages[0]}`
        : `Pages ${pages.join(', ')}`;

  function formatSignedAt(iso: string | Date): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    const datePart = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const timePart = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    return `${datePart}, ${timePart}`;
  }
</script>

{#snippet signatures(id: string, record: VerificationRecord | null)}
  {@const check = markChecks[id]}
  <div class="mt-4 border-t border-black/5 pt-3 text-sm dark:border-white/10" aria-live="polite" data-signature-marks>
    <p class="text-neutral-500 dark:text-neutral-400">Signatures</p>
    {#if !check || check.status === 'checking'}
      <p class="mt-1 text-neutral-500 dark:text-neutral-400">
        Checking{check && check.total > 1 ? ` page ${check.page} of ${check.total}` : ''}…
      </p>
    {:else if check.status === 'failed'}
      <p class="mt-1">The pages couldn't be read to check for signatures.</p>
    {:else if check.marks.length === 0}
      <p class="mt-1">No invisible watermark found. The PDF has no signature made with RayPDF, or one that was saved before RayPDF added it, or altered since.</p>
    {:else}
      <ul class="mt-1 space-y-2">
        {#each check.marks as mark (`${mark.documentTag} ${mark.signedAt.getTime()}`)}
          {@const origin = originOf(mark, record)}
          <li>
            <p class="font-medium {origin === 'other' ? 'text-amber-700 dark:text-amber-400' : ''}">{ORIGIN_TEXT[origin]}</p>
            <p class="text-xs text-neutral-500 dark:text-neutral-400">
              {pageList(mark.pages)} · {formatSignedAt(mark.signedAt)} · ID
              <span class="font-mono">{mark.documentTag}</span>
            </p>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/snippet}

<div class="flex w-full flex-col gap-3">
  <p class="text-center text-xs text-neutral-400 dark:text-neutral-500">
    Checks for the record RayPDF (or Signy, its earlier name) adds when it saves a PDF, and for the invisible watermark in
    its signatures, which says which document each one was made for. Neither is a cryptographic guarantee: they don't
    show whether the pages were edited afterward.
  </p>

  {#each documents as doc (doc.id)}
    {@const result = results[doc.id] ?? { status: 'checking' }}
    {@const foreign = result.status === 'found' && hasForeignSignature(doc.id, result.record)}
    <div class="w-full rounded-2xl border p-5
      {result.status === 'found' && !foreign
        ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40'
        : result.status === 'not-found' || foreign
          ? 'border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40'
          : result.status === 'error'
            ? 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40'
            : 'border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900'}"
    >
      {#if result.status === 'checking'}
        <p class="truncate text-sm text-neutral-500 dark:text-neutral-400">Checking {doc.file.name}…</p>
      {:else if result.status === 'found'}
        {#if foreign}
          <div class="flex items-center gap-2 text-amber-700 dark:text-amber-400">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="h-5 w-5 shrink-0">
              <circle cx="12" cy="12" r="9" />
              <path stroke-linecap="round" d="M12 8v5M12 16h.01" />
            </svg>
            <span class="font-medium">Signature from another document</span>
          </div>
          <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
            This PDF has a RayPDF record, but a signature in it was made for a different document. It may have been copied
            from there, or the files may have been combined with another tool.
          </p>
        {:else}
          <div class="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="h-5 w-5 shrink-0">
              <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            <span class="font-medium">RayPDF record found</span>
          </div>
        {/if}
        <dl class="mt-4 space-y-2 text-sm">
          <div class="flex justify-between gap-4">
            <dt class="text-neutral-500 dark:text-neutral-400">File</dt>
            <dd class="min-w-0 truncate text-right font-medium">{doc.file.name}</dd>
          </div>
          <div class="flex justify-between gap-4">
            <dt class="text-neutral-500 dark:text-neutral-400">Document name</dt>
            <dd class="min-w-0 truncate text-right font-medium">{result.record.documentName}</dd>
          </div>
          <div class="flex justify-between gap-4">
            <dt class="text-neutral-500 dark:text-neutral-400">Exported</dt>
            <dd class="text-right font-medium">{formatSignedAt(result.record.signedAt)}</dd>
          </div>
          {#if result.record.watermarkText}
            <div class="flex justify-between gap-4">
              <dt class="text-neutral-500 dark:text-neutral-400">Watermark text</dt>
              <dd class="min-w-0 whitespace-pre-wrap text-right font-medium">{result.record.watermarkText}</dd>
            </div>
          {/if}
          <div class="flex justify-between gap-4">
            <dt class="text-neutral-500 dark:text-neutral-400">Document ID</dt>
            <dd class="min-w-0 truncate text-right font-mono text-xs">{result.record.documentId}</dd>
          </div>
        </dl>
        {@render signatures(doc.id, result.record)}
      {:else if result.status === 'not-found'}
        <div class="flex items-center gap-2 text-amber-700 dark:text-amber-400">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="h-5 w-5 shrink-0">
            <circle cx="12" cy="12" r="9" />
            <path stroke-linecap="round" d="M12 8v5M12 16h.01" />
          </svg>
          <span class="font-medium">No RayPDF record found</span>
        </div>
        <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
          "{doc.file.name}" doesn't carry a RayPDF export record. It may never have gone through RayPDF, or the
          metadata was stripped or overwritten by another tool since.
        </p>
        {@render signatures(doc.id, null)}
      {:else if result.status === 'locked'}
        <UnlockPdf id={doc.id} file={doc.file} />
      {:else}
        <div class="flex items-center gap-2 text-red-700 dark:text-red-400">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="h-5 w-5 shrink-0">
            <path stroke-linecap="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
          <span class="min-w-0 truncate font-medium">Couldn't read {doc.file.name}</span>
        </div>
        <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">{result.message}</p>
      {/if}
    </div>
  {/each}
</div>
