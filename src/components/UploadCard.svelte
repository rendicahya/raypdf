<script lang="ts">
  import { isFileAccepted, formatFileSize } from '../lib/utils/fileValidation';

  interface Props {
    title: string;
    /** What the button drawn in the card says; the whole card does the same. */
    buttonLabel: string;
    subtitle: string;
    accept?: string;
    /** Allow selecting/dropping more than one file at once. */
    multiple?: boolean;
    /** Shown when a rejected file is dropped or picked. */
    errorMessage?: string;
    /** Maximum allowed size per file, in bytes. Oversized files are skipped with a warning rather than silently dropped. */
    maxSizeBytes?: number;
    onFiles: (files: File[]) => void;
  }

  let {
    title,
    buttonLabel,
    subtitle,
    accept = '',
    multiple = false,
    errorMessage = 'That file type is not supported.',
    maxSizeBytes,
    onFiles,
  }: Props = $props();

  let isDragging = $state(false);
  let error: string | null = $state(null);
  let inputEl: HTMLInputElement;

  function handleFiles(files: FileList | null) {
    const candidates = multiple ? Array.from(files ?? []) : Array.from(files ?? []).slice(0, 1);
    if (candidates.length === 0) return;

    const typeAccepted = candidates.filter((file) => isFileAccepted(file, accept));
    if (typeAccepted.length === 0) {
      error = errorMessage;
      return;
    }

    if (!maxSizeBytes) {
      error = null;
      onFiles(typeAccepted);
      return;
    }

    const tooLarge = typeAccepted.filter((file) => file.size > maxSizeBytes);
    const sized = typeAccepted.filter((file) => file.size <= maxSizeBytes);

    if (sized.length === 0) {
      error = `File${tooLarge.length > 1 ? 's are' : ' is'} too large. The limit is ${formatFileSize(maxSizeBytes)}.`;
      return;
    }

    // Oversized files are always surfaced, even when other files in the same
    // drop are still accepted, so nothing silently disappears.
    error =
      tooLarge.length > 0
        ? `Skipped (over ${formatFileSize(maxSizeBytes)}): ${tooLarge.map((f) => f.name).join(', ')}`
        : null;
    onFiles(sized);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    isDragging = false;
    handleFiles(e.dataTransfer?.files ?? null);
  }
</script>

<button
  type="button"
  class="group flex min-h-64 w-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-8
    text-center shadow-sm transition-colors {isDragging
    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950'
    : `bg-white hover:border-blue-400 hover:bg-blue-50/50 dark:bg-neutral-900 dark:hover:border-blue-500 dark:hover:bg-blue-950/30 ${
        error ? 'border-red-400' : 'border-blue-300 dark:border-blue-800'
      }`}"
  ondragover={(e) => { e.preventDefault(); isDragging = true; }}
  ondragleave={() => (isDragging = false)}
  ondrop={onDrop}
  onclick={() => inputEl.click()}
>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    class="h-10 w-10 text-blue-600 transition-transform group-hover:-translate-y-0.5 dark:text-blue-400"
  >
    <path stroke-linecap="round" stroke-linejoin="round" d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5" />
    <path stroke-linecap="round" stroke-linejoin="round" d="M12 17v-5.5m0 0L9.75 13.75M12 11.5l2.25 2.25" />
  </svg>
  <span class="text-lg font-semibold">{title}</span>
  <span
    class="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors group-hover:bg-blue-700"
  >
    {buttonLabel}
  </span>
  <span class="text-sm text-neutral-600 dark:text-neutral-400">{subtitle}</span>
  {#if error}
    <span class="text-sm text-red-600 dark:text-red-400">{error}</span>
  {/if}
</button>

<input
  bind:this={inputEl}
  type="file"
  {accept}
  {multiple}
  class="hidden"
  onchange={(e) => {
    handleFiles((e.target as HTMLInputElement).files);
    (e.target as HTMLInputElement).value = '';
  }}
/>
