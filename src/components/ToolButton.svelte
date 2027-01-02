<script lang="ts">
  import type { Snippet } from 'svelte';
  import { tooltip } from '../lib/utils/tooltip';
  import { touchScreen } from '../stores/layout';

  // A tool's button in the bottom toolbar: an icon with a tooltip, filled in
  // the tool's colour while it's on. A touch screen shows no tooltips, so
  // there the tool's name stands under its icon (the button is then as wide
  // as FloatingControls' --tool-cell, its name as big as --tool-name).

  interface Props {
    label: string;
    /** The name under the icon on a touch screen: short, and part of `label`. */
    name: string;
    tip: string;
    /** Whether the tool is on; left out for a button that isn't a tool (Add image). */
    active?: boolean;
    /** The classes while the tool is on, e.g. 'border-red-600 bg-red-600 text-white'. */
    activeClass?: string;
    disabled?: boolean;
    /** For a button that opens a menu (Recognize text). */
    menuOpen?: boolean;
    /** Stands out in the row, with its name beside the icon where a mouse is used (Signature). */
    primary?: boolean;
    onclick: (e: MouseEvent) => void;
    /** The icon's SVG content (24×24 view box, stroked). */
    children: Snippet;
  }

  let {
    label,
    name,
    tip,
    active,
    activeClass = '',
    disabled = false,
    menuOpen,
    primary = false,
    onclick,
    children,
  }: Props = $props();

  const OFF_CLASS =
    'border-neutral-200 text-neutral-600 group-hover:bg-neutral-100 dark:border-neutral-800 dark:text-neutral-300 dark:group-hover:bg-neutral-800';
  const PRIMARY_OFF_CLASS =
    'border-indigo-300 bg-indigo-50 text-indigo-700 group-hover:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-950 dark:text-indigo-200 dark:group-hover:bg-indigo-900';
</script>

<button
  type="button"
  aria-label={label}
  aria-pressed={active}
  aria-haspopup={menuOpen === undefined ? undefined : 'menu'}
  aria-expanded={menuOpen}
  use:tooltip={tip}
  {disabled}
  class="group flex shrink-0 flex-col items-center rounded-full disabled:cursor-not-allowed disabled:opacity-30
    {$touchScreen ? 'w-[var(--tool-cell)]' : ''}"
  {onclick}
>
  <span
    class="flex h-9 items-center justify-center gap-1.5 rounded-full border transition-colors
      {primary && !$touchScreen ? 'w-[4.75rem]' : 'w-9'}
      {active ? activeClass : primary ? PRIMARY_OFF_CLASS : OFF_CLASS}"
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-5 w-5 shrink-0">
      {@render children()}
    </svg>
    {#if primary && !$touchScreen}<span class="text-sm font-medium">{name}</span>{/if}
  </span>
  {#if $touchScreen}
    <span
      data-tool-name
      class="mt-0.5 whitespace-nowrap text-[length:var(--tool-name)] leading-3 tracking-tight
        {primary ? 'font-semibold text-indigo-700 dark:text-indigo-300' : 'text-neutral-600 dark:text-neutral-300'}"
    >
      {name}
    </span>
  {/if}
</button>
