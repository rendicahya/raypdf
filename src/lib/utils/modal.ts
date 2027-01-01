/**
 * Makes an element with role="dialog" behave like one: focus moves into it
 * (to its [data-autofocus] element, otherwise the dialog itself), Tab stays
 * inside, Escape closes it, and focus goes back to where it was afterwards.
 * The editor's shortcuts don't reach the page behind while it's open.
 *
 * The listener is on the document, after the dialog's own handlers and before
 * the editor's on the window; a menu open inside the dialog takes its keys in
 * the capture phase, so Escape closes that first.
 */
export function modal(node: HTMLElement, onClose: () => void) {
  const before = document.activeElement as HTMLElement | null;
  let close = onClose;

  const focusable = () =>
    [
      ...node.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
      ),
    ].filter((el) => el.getClientRects().length > 0 && el.tabIndex >= 0);

  // Once the dialog is in place: use:portal moves it, which would drop the focus.
  queueMicrotask(() => {
    if (!node.isConnected || node.contains(document.activeElement)) return;
    (node.querySelector<HTMLElement>('[data-autofocus]') ?? node).focus();
  });

  function onKeydown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      const items = focusable();
      if (items.length === 0) return;
      const [first, last] = [items[0], items[items.length - 1]];
      const at = document.activeElement as HTMLElement | null;
      // Focus can also be on the dialog itself, or nowhere (its button was just turned off).
      const outside = !at || !items.includes(at);
      if (e.shiftKey ? outside || at === first : at === last || !node.contains(at)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    } else if ((e.ctrlKey || e.metaKey) && ['s', 'p'].includes(e.key.toLowerCase())) {
      // The browser would save or print the editor page instead.
      e.preventDefault();
    }
  }

  document.addEventListener('keydown', onKeydown);

  return {
    update(next: () => void) {
      close = next;
    },
    destroy() {
      document.removeEventListener('keydown', onKeydown);
      if (before?.isConnected) before.focus();
    },
  };
}
