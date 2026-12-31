/**
 * The parts of loader.ts that don't need pdf.js, kept apart so the front page
 * (through the editor store and docCache) doesn't download it. loader.ts
 * exports them too, for code that has pdf.js anyway.
 */

/** Whether pdf.js refused a file because it needs a password to open (or the one given was wrong). */
export function isPasswordError(e: unknown): boolean {
  return e instanceof Error && e.name === 'PasswordException';
}

/**
 * Combines the page's own intrinsic rotation with any additional rotation
 * the user chose, so a "rotate" button always turns the page relative to
 * what's currently on screen rather than fighting the source PDF's own
 * /Rotate value.
 */
export function getTotalRotation(page: { rotate: number }, extraRotation = 0): number {
  return ((page.rotate + extraRotation) % 360 + 360) % 360;
}
