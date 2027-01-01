<script lang="ts">
  import { useRegisterSW } from 'virtual:pwa-register/svelte';

  /** How often an open tab asks the server for a newer version. */
  const UPDATE_CHECK_MS = 10_000;

  const { needRefresh, updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      const check = () => {
        // Skip while offline, while a new version is already installing, or in a background tab.
        if (!navigator.onLine || registration.installing || document.visibilityState !== 'visible') return;
        registration.update().catch(() => {});
      };
      setInterval(check, UPDATE_CHECK_MS);
      // Coming back to the tab checks straight away instead of waiting for the next tick.
      document.addEventListener('visibilitychange', check);
    },
  });
</script>

{#if $needRefresh}
  <!-- At the top, above everything: the editor's bottom toolbar (z-[65]) sits
       where a bottom-centred toast would, and the download toast is bottom right. -->
  <div
    role="status"
    class="fixed left-1/2 top-4 z-[100] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border
      border-neutral-200 bg-white px-4 py-3 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
  >
    <span>A new version of RayPDF is available.</span>
    <button
      type="button"
      class="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 font-medium text-white transition-colors
        hover:bg-blue-700"
      onclick={() => updateServiceWorker(true)}
    >
      Reload to update
    </button>
    <button
      type="button"
      aria-label="Dismiss"
      class="shrink-0 text-neutral-500 dark:text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
      onclick={() => ($needRefresh = false)}
    >
      ×
    </button>
  </div>
{/if}
