/** Editing a text field from outside it, as the browser's own menu would. */

export type TextField = HTMLInputElement | HTMLTextAreaElement;

const TEXT_INPUT_TYPES = ['text', 'search', 'password', 'number', 'email', 'tel', 'url'];

/** The text field an event landed on, or null (checkboxes, sliders, and the like aren't text fields). */
export function textFieldOf(target: EventTarget | null): TextField | null {
  if (target instanceof HTMLTextAreaElement) return target.disabled ? null : target;
  if (target instanceof HTMLInputElement && TEXT_INPUT_TYPES.includes(target.type)) {
    return target.disabled ? null : target;
  }
  return null;
}

/** Whether some of the field's text is selected. */
export function hasSelectedText(field: TextField): boolean {
  // Number fields don't tell; copying nothing does no harm.
  if (field.selectionStart === null) return field.value !== '';
  return field.selectionStart !== field.selectionEnd;
}

/**
 * Types `text` over the field's selection. It goes through execCommand so the
 * field's own undo, maxlength, and input events all work, as with a real paste.
 */
export function insertText(field: TextField, text: string): boolean {
  if (!field.isConnected) return false;
  if (document.activeElement !== field) field.focus();
  return document.execCommand('insertText', false, text);
}
