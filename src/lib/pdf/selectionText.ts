import { LIST_MARKER, isColumnGap, type Line, type Piece } from './textLayout';

// Copying from the text layer: the browser would end every line of the page
// with a line break, so a paragraph pasted elsewhere comes out broken at the
// page's line ends. This rebuilds the selection from the spans' positions
// instead: lines of one paragraph are joined with a space, paragraphs end with
// a line break, and a word split across lines by a hyphen is put back together.

const TEXT_LAYER = '.pdf-text-layer';

/** True when the selection covers text in a page's text layer. */
export function selectionInTextLayer(selection: Selection | null): boolean {
  if (!selection || selection.isCollapsed) return false;
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    for (const layer of document.querySelectorAll<HTMLElement>(TEXT_LAYER)) {
      if (range.intersectsNode(layer)) return true;
    }
  }
  return false;
}

/**
 * The selected text with each paragraph on one line. Falls back to the
 * browser's own text when the selection isn't in a text layer.
 */
export function selectedText(selection: Selection | null): string {
  if (!selection || selection.isCollapsed) return '';
  const parts: string[] = [];
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    for (const layer of document.querySelectorAll<HTMLElement>(TEXT_LAYER)) {
      if (!range.intersectsNode(layer)) continue;
      const text = layerText(layer, range);
      if (text) parts.push(text);
    }
  }
  return parts.length > 0 ? parts.join('\n') : selection.toString();
}

type SpanPiece = Piece & { selected: string | null };
type SpanLine = Omit<Line, 'pieces'> & { pieces: SpanPiece[] };

function layerText(layer: HTMLElement, range: Range): string {
  const rotation = Number(layer.getAttribute('data-main-rotation')) || 0;
  const layerRect = layer.getBoundingClientRect();
  // Every span on the page, not only the selected ones: whether a line is
  // short (the end of a paragraph) needs the whole line.
  const pieces: SpanPiece[] = [];
  for (const span of layer.querySelectorAll<HTMLElement>('span')) {
    const text = span.textContent ?? '';
    if (!text || span.getAttribute('role') === 'img') continue;
    const box = uprightBox(span.getBoundingClientRect(), layerRect, rotation);
    if (box.height <= 0) continue;
    pieces.push({
      text,
      x: box.left,
      y: box.bottom,
      width: box.width,
      size: box.height,
      bold: false,
      italic: false,
      fontName: '',
      selected: selectedPart(span, range),
    });
  }
  const words = pageWords(pieces);
  const paragraphs: string[] = [];
  for (const paragraph of groupParagraphs(groupLines(pieces))) {
    let text = '';
    for (const line of paragraph) {
      const part = joinPieces(line.pieces.filter((p) => p.selected));
      if (!part) continue;
      if (!text) text = part;
      else if (/\p{L}-$/u.test(text.trimEnd()) && /^\p{L}/u.test(part.trimStart())) {
        text = joinHyphenated(text.trimEnd(), part.trimStart(), words);
      } else text = `${text.trimEnd()} ${part.trimStart()}`;
    }
    if (text.trim()) paragraphs.push(text.trim());
  }
  return paragraphs.join('\n');
}

/** Every word on the page, lowercased, hyphenated words both whole and in parts. */
function pageWords(pieces: SpanPiece[]): Set<string> {
  const words = new Set<string>();
  for (const piece of pieces) {
    for (const word of piece.text.toLowerCase().match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? []) {
      words.add(word);
    }
  }
  return words;
}

/**
 * Joins a line ending in "word-" to the next line. The hyphen stays (a
 * compound like "self-aware" keeps it), unless the page itself writes the
 * word without one elsewhere and never with one, which shows the hyphen only
 * broke the word at the line end.
 */
function joinHyphenated(text: string, next: string, words: Set<string>): string {
  const head = (text.match(/[\p{L}\p{N}]+-$/u)?.[0] ?? '').slice(0, -1).toLowerCase();
  const tail = (next.match(/^[\p{L}\p{N}]+/u)?.[0] ?? '').toLowerCase();
  const broken = head && tail && words.has(head + tail) && !words.has(`${head}-${tail}`);
  return broken ? text.slice(0, -1) + next : text + next;
}

/** A span's box as if the page weren't turned, in pixels from the layer's corner. */
function uprightBox(rect: DOMRect, layer: DOMRect, rotation: number) {
  switch (rotation) {
    case 90:
      return { left: rect.top - layer.top, bottom: layer.right - rect.left, width: rect.height, height: rect.width };
    case 180:
      return { left: layer.right - rect.right, bottom: layer.bottom - rect.top, width: rect.width, height: rect.height };
    case 270:
      return { left: layer.bottom - rect.bottom, bottom: rect.right - layer.left, width: rect.height, height: rect.width };
    default:
      return { left: rect.left - layer.left, bottom: rect.bottom - layer.top, width: rect.width, height: rect.height };
  }
}

/** The part of a span's text inside `range`, or null if none of it is. */
function selectedPart(span: HTMLElement, range: Range): string | null {
  if (!range.intersectsNode(span)) return null;
  const text = span.textContent ?? '';
  const start = span.contains(range.startContainer) ? offsetIn(span, range.startContainer, range.startOffset) : 0;
  const end = span.contains(range.endContainer) ? offsetIn(span, range.endContainer, range.endOffset) : text.length;
  const part = text.slice(start, end);
  return part ? part : null;
}

function offsetIn(span: HTMLElement, node: Node, offset: number): number {
  const before = document.createRange();
  before.selectNodeContents(span);
  before.setEnd(node, offset);
  return before.toString().length;
}

// Lines in the text layer's order (the order the file writes its text, which
// keeps columns apart), not sorted by height on the page.
function groupLines(pieces: SpanPiece[]): SpanLine[] {
  const lines: SpanLine[] = [];
  for (const piece of pieces) {
    const line = lines.at(-1);
    const last = line?.pieces.at(-1);
    if (line && last && Math.abs(piece.y - line.y) < Math.max(piece.size, line.size) * 0.4 && piece.x > last.x - last.size) {
      line.pieces.push(piece);
      line.size = Math.max(line.size, piece.size);
      line.right = Math.max(line.right, piece.x + piece.width);
    } else {
      lines.push({ pieces: [piece], y: piece.y, size: piece.size, left: piece.x, right: piece.x + piece.width });
    }
  }
  return lines;
}

// Like textLayout.ts's groupParagraphs, but judged from the neighbouring lines
// rather than the page's margins, so it works inside a column too.
function groupParagraphs(lines: SpanLine[]): SpanLine[][] {
  const paragraphs: SpanLine[][] = [];
  let previous: SpanLine | null = null;
  let spacing = 0;
  for (const line of lines) {
    const current = paragraphs.at(-1);
    const gap = previous ? line.y - previous.y : 0;
    const continues =
      previous !== null &&
      current !== undefined &&
      gap > 0 &&
      gap < Math.max(line.size, previous.size) * 1.75 &&
      // A wider gap than between the paragraph's earlier lines.
      (spacing === 0 || gap < spacing * 1.3) &&
      Math.abs(line.size - previous.size) < previous.size * 0.15 &&
      !hasColumns(line) &&
      !hasColumns(previous) &&
      // A line ending well short of the next one ends its paragraph, unless
      // it ends in a word broken by a hyphen.
      (previous.right > line.right - (line.right - line.left) * 0.15 || hyphenated(previous, line)) &&
      // A line further in than the one above starts a new paragraph.
      line.left < previous.left + line.size &&
      line.left > previous.left - line.size * 4 &&
      !LIST_MARKER.test(line.pieces.map((p) => p.text).join(' '));
    if (continues) {
      current.push(line);
      spacing = spacing === 0 ? gap : Math.min(spacing, gap);
    } else {
      paragraphs.push([line]);
      spacing = 0;
    }
    previous = line;
  }
  return paragraphs;
}

function hyphenated(previous: SpanLine, line: SpanLine): boolean {
  return /\p{L}-\s*$/u.test(previous.pieces.at(-1)?.text ?? '') && /^\s*\p{Ll}/u.test(line.pieces[0]?.text ?? '');
}

function hasColumns(line: SpanLine): boolean {
  return line.pieces.some((p, i) => i > 0 && isColumnGap(line.pieces[i - 1], p));
}

/** The selected text of one line's pieces, with spaces or tabs where the page has gaps. */
function joinPieces(pieces: SpanPiece[]): string {
  let text = '';
  pieces.forEach((piece, i) => {
    const part = piece.selected ?? '';
    const previous = pieces[i - 1];
    if (previous) {
      const gap = piece.x - (previous.x + previous.width);
      if (isColumnGap(previous, piece)) text = text.trimEnd() + '\t';
      else if (gap > piece.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(part)) text += ' ';
    }
    text += part;
  });
  return text;
}
