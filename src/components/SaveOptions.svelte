<script lang="ts">
  import { tick } from 'svelte';
  import {
    stripEmbeddedScripts,
    keepItemsEditable,
    securePdf,
    passwordProtect,
    savePassword,
  } from '../stores/exportOptions';
  import { tooltip } from '../lib/utils/tooltip';

  // The Save menu's last row: what applies to every save, folded into one
  // line that says which options are on. It starts open only when a password
  // is asked for but still missing, since nothing can be saved until it's in.
  const passwordMissing = $derived($passwordProtect && !$savePassword);
  let open = $state($passwordProtect && !$savePassword);
  let showPassword = $state(false);
  let optionsEl: HTMLElement | undefined = $state();

  const active = $derived(
    [
      $keepItemsEditable && 'editable when reopened',
      $stripEmbeddedScripts && 'JavaScript removed',
      $securePdf && 'copying locked',
      $passwordProtect && !passwordMissing && 'password',
    ].filter((label) => label !== false),
  );

  async function toggle() {
    open = !open;
    if (!open) return;
    await tick();
    optionsEl?.scrollIntoView({ block: 'nearest' });
  }

  /** Ready to type in while there's no password yet, just after the switch is turned on included. */
  function focusWhenEmpty(field: HTMLInputElement) {
    if (!$savePassword) field.focus();
  }
</script>

{#snippet option(label: string, checked: boolean, set: (on: boolean) => void)}
  <label class="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
    <input
      type="checkbox"
      class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-neutral-300 text-blue-600
        focus:ring-blue-500 dark:border-neutral-600"
      {checked}
      onchange={(e) => set(e.currentTarget.checked)}
    />
    <span>{label}</span>
  </label>
{/snippet}

<div class="mt-1 border-t border-neutral-200 pt-1 dark:border-neutral-700">
  <button
    type="button"
    role="menuitem"
    aria-expanded={open}
    data-save-options
    class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-neutral-700 transition-colors
      hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
    onclick={toggle}
  >
    <span class="min-w-0 flex-1">
      <span class="block">Options</span>
      {#if passwordMissing}
        <span class="block text-xs text-amber-700 dark:text-amber-400">Enter a password to be able to save</span>
      {:else}
        <span class="block text-xs text-neutral-500 dark:text-neutral-400">
          {active.length > 0 ? `On: ${active.join(', ')}` : 'All off'}
        </span>
      {/if}
    </span>
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      class="h-4 w-4 shrink-0 text-neutral-500 transition-transform dark:text-neutral-400 {open ? 'rotate-180' : ''}"
    >
      <path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" />
    </svg>
  </button>

  {#if open}
    <div bind:this={optionsEl} role="group" aria-label="Save options" class="flex flex-col gap-2 px-3 pb-2 pt-1">
      {@render option(
        'Keep text, shapes, and images editable when reopened in RayPDF (signatures are always flattened)',
        $keepItemsEditable,
        (on) => ($keepItemsEditable = on),
      )}
      {@render option('Strip embedded JavaScript from the PDF', $stripEmbeddedScripts, (on) => ($stripEmbeddedScripts = on))}
      {@render option('Secure PDF (disable text/content copying)', $securePdf, (on) => ($securePdf = on))}
      {@render option('Require a password to open', $passwordProtect, (on) => ($passwordProtect = on))}

      {#if $passwordProtect}
        <div class="ml-5 flex flex-col gap-1">
          <div class="flex items-center gap-1">
            <input
              type={showPassword ? 'text' : 'password'}
              autocomplete="new-password"
              placeholder="Password"
              aria-label="Password for the saved PDF"
              use:focusWhenEmpty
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
  {/if}
</div>
