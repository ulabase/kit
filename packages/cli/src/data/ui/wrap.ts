/** Lines broken between the words, to be read and to be written. */
import { cut } from './json.js';
import type { Piece } from './json.js';

export interface Segment {
  start: number;
  /** The end is excluded. The blanks a line is broken at belong to the segment they end. */
  end: number;
}

/**
 * Where a line is broken to fit a width. The segments hold all of its characters. Those after the first
 * have `hang` columns less. A word longer than a segment is broken where it must.
 */
export function segments(line: string, width: number, hang = 0): Segment[] {
  const found: Segment[] = [];
  // the line is not broken inside the blanks it begins with
  const text = /^\s*/u.exec(line)![0].length;
  let start = 0;
  for (;;) {
    const room = Math.max(1, width - (start > 0 ? hang : 0));
    if (line.length - start <= room) return [...found, { start, end: line.length }];
    let end = start + room;
    while (end > start && end > text && !/\s/u.test(line[end]!)) end--;
    if (end <= start || end <= text) end = start + room;
    else while (end < line.length && /\s/u.test(line[end]!)) end++;
    found.push({ start, end });
    if (end === line.length) return found;
    start = end;
  }
}

/** A line in colors, broken to fit a width. The lines after the first begin with `hang` blanks. */
export function wrapWords(line: Piece[], width: number, hang = 0): Piece[][] {
  const margin = Math.min(hang, Math.max(0, width - 10));
  const text = line.map(piece => piece.text).join('');
  return segments(text, width, margin).map(({ start, end }, i) => {
    // the blanks it is broken at are not shown
    const shown = end < text.length ? text.slice(start, end).trimEnd().length : end - start;
    const pieces = cut(line, start, shown);
    return i > 0 && margin > 0 ? [{ text: ' '.repeat(margin) }, ...pieces] : pieces;
  });
}
