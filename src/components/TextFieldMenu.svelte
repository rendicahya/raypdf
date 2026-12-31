<script lang="ts">
  import { fly } from 'svelte/transition';
  import ContextMenu, { type ContextMenuItem } from './ContextMenu.svelte';
  import { MENU_ICONS } from '../lib/utils/menuIcons';
  import { hasSelectedText, insertText, textFieldOf, type TextField } from '../lib/utils/textField';

  // The right-click menu of every text field in the app. The field keeps the
  // focus throughout, since losing it closes a text box or comment being typed.

  let menu: { x: number; y: number; items: ContextMenuItem[] } | null = $state(null);
  let message: string | null = $state(null);
  /** The field waiting for the clipboard's text (the browser may be asking permission). */
  let pasting: TextField | null = null;

  $effect(() => {
    if (!message) return;
    const timer = setTimeout(() => (message = null), 6000);
    return () => clearTimeout(timer);
  });

  function onContextMenu(e: MouseEvent) {
    const field = textFieldOf(e.target);
    if (!field) return;
    e.preventDefault();
    const canEdit = !field.readOnly;
    // Browsers don't let a password be copied out of its field.
    const canCopy = field.type !== 'password' && hasSelectedText(field);
    menu = {
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          label: 'Cut',
          icon: MENU_ICONS.cut,
          hint: 'Ctrl+X',
          disabled: !canEdit || !canCopy,
          onSelect: () => document.execCommand('cut'),
        },
        {
          label: 'Copy',
          icon: MENU_ICONS.copy,
          hint: 'Ctrl+C',
          disabled: !canCopy,
          onSelect: () => document.execCommand('copy'),
        },
        {
          label: 'Paste',
          icon: MENU_ICONS.paste,
          hint: 'Ctrl+V',
          disabled: !canEdit,
          onSelect: () => paste(field),
        },
        {
          label: 'Select all',
          icon: MENU_ICONS.selectAll,
          hint: 'Ctrl+A',
          separatorBefore: true,
          disabled: field.value === '',
          onSelect: () => field.select(),
        },
      ],
    };
  }

  async function paste(field: TextField) {
    message = null;
    pasting = field;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) message = "There's no text to paste.";
      else if (field.isConnected && !insertText(field, text)) throw new Error('insertText failed');
    } catch {
      message = "The browser didn't allow pasting from the menu. Press Ctrl+V instead.";
    } finally {
      pasting = null;
    }
  }

  // Runs ahead of every other window listener (App mounts this first), so a
  // press on the menu isn't taken for a click outside the field's own panel.
  function onPointerDownCapture(e: PointerEvent) {
    if ((e.target as Element | null)?.closest?.('[data-keep-focus]')) e.stopImmediatePropagation();
  }

  // The browser's permission question takes the window's focus, not the
  // field's: the field is still the active element, so it isn't left yet.
  function onBlurCapture(e: FocusEvent) {
    if (pasting && e.target === pasting && document.activeElement === pasting) e.stopImmediatePropagation();
  }
</script>

<svelte:window
  oncontextmenu={onContextMenu}
  onpointerdowncapture={onPointerDownCapture}
  onblurcapture={onBlurCapture}
/>

{#if menu}
  {#key menu}
    <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => (menu = null)} keepFocus />
  {/key}
{/if}

{#if message}
  <div
    role="alert"
    transition:fly={{ y: 12, duration: 180 }}
    class="fixed bottom-4 left-1/2 z-[100] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl border border-neutral-200
      bg-white px-3 py-2 text-sm text-neutral-700 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
  >
    {message}
  </div>
{/if}
