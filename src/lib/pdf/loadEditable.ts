import { PDFDict, PDFDocument, PDFInvalidObject, PDFRef } from '@cantoo/pdf-lib';

// Opening files with pdf-lib, encrypted ones included. No pdf.js here, so the
// reorder worker can use it too.

type LoadOptions = NonNullable<Parameters<typeof PDFDocument.load>[1]>;

/**
 * Loads a PDF for editing with pdf-lib. A file that opens without a password
 * but has its permissions locked (copying, printing, …) is still encrypted,
 * and pdf-lib refuses to edit it; the empty password decrypts it, so it can
 * be edited and is saved without the lock. Ignored for unencrypted files.
 */
export async function loadEditablePdf(bytes: ArrayBuffer | Uint8Array, options: LoadOptions = {}): Promise<PDFDocument> {
  const withPassword = { password: '', ...options };
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(bytes, withPassword);
  } catch (e) {
    const repaired = withoutStaleEncryption(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    if (!repaired) throw e;
    pdfDoc = await PDFDocument.load(repaired, withPassword);
  }
  restoreTrailer(pdfDoc);
  return pdfDoc;
}

/**
 * pdf-lib decrypts a file's cross-reference streams too, which are never
 * encrypted. They come out as broken objects, so the document loses its
 * metadata (named there), and a copy saved from it still carries them, and
 * with them the note that it's encrypted, so pdf-lib couldn't open that copy
 * again. This drops them and finds the metadata they name.
 */
function restoreTrailer(pdfDoc: PDFDocument): void {
  const { context } = pdfDoc;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFInvalidObject)) continue;
    const bytes = new Uint8Array(object.sizeInBytes());
    object.copyBytesInto(bytes, 0);
    const dict = latin1(bytes, 0, 4096).split('stream')[0];
    if (!/\/Type\s*\/XRef\b/.test(dict)) continue;
    context.delete(ref);
    const info = dict.match(/\/Info\s+(\d+)\s+(\d+)\s+R/);
    const infoRef = info && PDFRef.of(Number(info[1]), Number(info[2]));
    if (infoRef && context.lookup(infoRef) instanceof PDFDict) context.trailerInfo.Info = infoRef;
  }
}

/**
 * RayPDF used to save unlocked files with that leftover note (see
 * restoreTrailer). If a file's own, final cross-reference says it isn't
 * encrypted, returns a copy with other mentions of encryption blanked out.
 */
function withoutStaleEncryption(bytes: Uint8Array): Uint8Array | null {
  const start = latin1(bytes, Math.max(0, bytes.length - 1024), 1024).match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  if (!start) return null;
  const trailer = latin1(bytes, Number(start[1]), 4096).split('stream')[0];
  if (!/\/Type\s*\/XRef\b/.test(trailer) || /\/(Encrypt|Prev)\b/.test(trailer)) return null;

  const name = new TextEncoder().encode('/Encrypt');
  const copy = bytes.slice();
  let found = false;
  for (let at = copy.indexOf(name[0]); at >= 0; at = copy.indexOf(name[0], at + 1)) {
    if (!name.every((byte, i) => copy[at + i] === byte)) continue;
    // Only the whole name, not /EncryptMetadata.
    if (/[A-Za-z]/.test(String.fromCharCode(copy[at + name.length] ?? 0))) continue;
    copy[at + 1] = 'X'.charCodeAt(0);
    found = true;
  }
  return found ? copy : null;
}

function latin1(bytes: Uint8Array, start: number, length: number): string {
  let text = '';
  for (const byte of bytes.subarray(start, start + length)) text += String.fromCharCode(byte);
  return text;
}
