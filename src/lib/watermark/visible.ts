/**
 * Visible watermark: composites signer/document metadata directly onto the
 * signature image (never onto the PDF page) so the two become a single,
 * flattened image before insertion. This makes the signature harder to
 * cleanly crop or reuse after a screenshot.
 */

import type { WatermarkPosition } from '../../stores/watermark';

export interface WatermarkOptions {
  /** Free-text watermark typed by the user; supports multiple lines. */
  customText?: string;
  /** Add the name of the document being signed as a line (`documentName`), controlled by a checkbox in the UI. */
  includeDocumentName?: boolean;
  /** The document's file name, filled in per document by export and the previews. */
  documentName?: string;
  /** Stamp the current date/time as an extra line, controlled by a checkbox in the UI. */
  includeTimestamp?: boolean;
  /** Where the text sits on top of the signature image. Defaults to 'center'. */
  position?: WatermarkPosition;
  /** The time to stamp; now when not given. */
  timestamp?: Date;
  /** 0 (invisible) – 1 (fully opaque). */
  opacity?: number;
  /** Font size as a ratio of the signature image's height. Defaults to 0.12. */
  fontScale?: number;
  /** CSS color for the watermark text. Defaults to '#000000'. */
  color?: string;
}

/** Formats as "1 Jan 2026, 14:30" — 24-hour time, locale-independent. */
export function formatTimestamp(date: Date): string {
  const datePart = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const timePart = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${datePart}, ${timePart}`;
}

const MAX_NAME_LENGTH = 40;

/** A file name as a watermark line: no ".pdf", and a long one shortened in the middle, since the end often tells versions apart. */
export function documentNameLine(fileName: string): string {
  const name = Array.from(fileName.replace(/\.pdf$/i, '').trim());
  if (name.length <= MAX_NAME_LENGTH) return name.join('');
  return `${name.slice(0, 24).join('').trimEnd()}…${name.slice(-15).join('').trimStart()}`;
}

/** Exported so the editor can render a live preview that matches the exported watermark. */
export function buildWatermarkLines(opts: WatermarkOptions): string[] {
  const lines: string[] = [];

  if (opts.customText?.trim()) {
    lines.push(
      ...opts.customText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    );
  }

  if (opts.includeDocumentName && opts.documentName) {
    const name = documentNameLine(opts.documentName);
    if (name) lines.push(name);
  }

  if (opts.includeTimestamp) {
    lines.push(formatTimestamp(opts.timestamp ?? new Date()));
  }

  return lines;
}

/** Exported so the editor can render a live preview using the same alignment rules. */
export function parsePosition(position: WatermarkPosition = 'center') {
  const [vAlign, hAlign] = position.split('-') as [string, string | undefined];
  const vertical = vAlign === 'top' || vAlign === 'bottom' ? vAlign : 'center';
  const horizontal = hAlign === 'left' || hAlign === 'right' ? hAlign : 'center';
  return { vertical, horizontal } as const;
}

/** The space kept around the watermark text, for a signature this tall. */
export function watermarkPadding(height: number): number {
  return height * 0.06;
}

let measuring: CanvasRenderingContext2D | null = null;

/** The font size for the lines: `wanted`, or smaller if the longest one wouldn't fit across the signature. */
export function fitWatermarkSize(lines: string[], width: number, height: number, wanted: number): number {
  measuring ??= document.createElement('canvas').getContext('2d');
  if (!measuring || lines.length === 0) return wanted;
  measuring.font = '100px sans-serif';
  const widest = Math.max(...lines.map((line) => measuring!.measureText(line).width)) / 100;
  const room = width - 2 * watermarkPadding(height);
  return widest > 0 && room > 0 ? Math.min(wanted, room / widest) : wanted;
}

/**
 * Draws the signature image plus a horizontal (non-rotated) text watermark
 * onto an offscreen canvas and returns the flattened result.
 */
export async function drawVisibleWatermark(
  signatureBlob: Blob,
  opts: WatermarkOptions = {},
): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(signatureBlob);

  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.drawImage(bitmap, 0, 0);

  const lines = buildWatermarkLines(opts);

  if (lines.length > 0) {
    const opacity = opts.opacity ?? 0.25;
    const wanted = Math.max(10, canvas.height * (opts.fontScale ?? 0.12));
    const fontSize = fitWatermarkSize(lines, canvas.width, canvas.height, wanted);
    const lineHeight = fontSize * 1.2;
    const padding = Math.round(watermarkPadding(canvas.height));
    const { vertical, horizontal } = parsePosition(opts.position);

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.fillStyle = opts.color ?? '#000000';
    ctx.font = `${fontSize}px sans-serif`;
    ctx.textBaseline = 'middle';

    ctx.textAlign = horizontal as CanvasTextAlign;
    const x =
      horizontal === 'left' ? padding : horizontal === 'right' ? canvas.width - padding : canvas.width / 2;

    const totalHeight = lineHeight * lines.length;
    const startY =
      vertical === 'top'
        ? padding + lineHeight / 2
        : vertical === 'bottom'
          ? canvas.height - padding - totalHeight + lineHeight / 2
          : canvas.height / 2 - totalHeight / 2 + lineHeight / 2;

    lines.forEach((line, i) => {
      ctx.fillText(line, x, startY + i * lineHeight);
    });
    ctx.restore();
  }

  return canvas;
}

/** The same as a PNG. */
export async function applyVisibleWatermark(signatureBlob: Blob, opts: WatermarkOptions = {}): Promise<Blob> {
  return signaturePng(await drawVisibleWatermark(signatureBlob, opts));
}

export function signaturePng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode watermarked signature'));
    }, 'image/png');
  });
}
