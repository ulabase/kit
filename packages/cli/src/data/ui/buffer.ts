/**
 * The text of the editor: its lines, the cursor, and what to go back to. Each change returns a new
 * buffer, and the old one is kept for the undo.
 */
import type { Key } from 'ink';
import { segments } from './wrap.js';

interface Snapshot {
  lines: string[];
  row: number;
  col: number;
}

export interface Buffer extends Snapshot {
  /** The column the cursor aims at when it goes up and down through shorter lines. */
  aim: number;
  past: Snapshot[];
  future: Snapshot[];
  /** The same on the screen, where a long line takes more than one. Only while going up and down. */
  across?: number;
  /** Whether the last change was a letter typed: the letters of a word are undone together. */
  typing: boolean;
}

export const INDENT = '  ';

/** A new buffer, with the cursor at the end of a line, or at the start of the first one. */
export function open(text: string, row?: number): Buffer {
  const lines = text.split('\n');
  const col = row === undefined ? 0 : lines[row]!.length;
  return { lines, row: row ?? 0, col, aim: col, past: [], future: [], typing: false };
}

export const textOf = (buffer: Buffer) => buffer.lines.join('\n');

/** The cursor somewhere else, inside the text. */
function at(buffer: Buffer, row: number, col: number, aim = col): Buffer {
  const r = Math.max(0, Math.min(row, buffer.lines.length - 1));
  return { ...buffer, row: r, col: Math.max(0, Math.min(col, buffer.lines[r]!.length)), aim, across: undefined, typing: false };
}

function changed(buffer: Buffer, next: Snapshot, typing = false): Buffer {
  const { lines, row, col, past } = buffer;
  const together = typing && buffer.typing;
  return { ...next, aim: next.col, past: together ? past : [...past, { lines, row, col }], future: [], typing };
}

/** The text between two places, each a line and a column, replaced. The cursor goes after the new one. */
export function replaceRange(buffer: Buffer, from: [number, number], to: [number, number], text: string, typing = false): Buffer {
  const before = buffer.lines[from[0]]!.slice(0, from[1]);
  const after = buffer.lines[to[0]]!.slice(to[1]);
  const added = `${before}${text}`.split('\n');
  const row = from[0] + added.length - 1;
  const col = added.at(-1)!.length;
  added[added.length - 1] += after;
  const lines = [...buffer.lines.slice(0, from[0]), ...added, ...buffer.lines.slice(to[0] + 1)];
  return changed(buffer, { lines, row, col }, typing);
}

/** A text typed or pasted at the cursor. */
export function insert(buffer: Buffer, text: string): Buffer {
  const here: [number, number] = [buffer.row, buffer.col];
  const clean = text.replace(/\r\n?/g, '\n').replace(/\t/g, INDENT).replace(/[^\P{Cc}\n]/gu, '');
  return clean === '' ? buffer : replaceRange(buffer, here, here, clean, /^\S$/u.test(clean));
}

/** A new line, as deep as the text asks: one step more after a bracket that opens. */
function breakLine(buffer: Buffer): Buffer {
  const line = buffer.lines[buffer.row]!;
  const here: [number, number] = [buffer.row, buffer.col];
  const depth = /^ */.exec(line.slice(0, buffer.col))![0];
  const opens = /[{[]\s*$/.test(line.slice(0, buffer.col));
  const closes = /^\s*[}\]]/.test(line.slice(buffer.col));
  const next = replaceRange(buffer, here, here, `\n${depth}${opens ? INDENT : ''}${opens && closes ? `\n${depth}` : ''}`);
  return opens && closes ? { ...next, row: next.row - 1, col: depth.length + INDENT.length, aim: depth.length + INDENT.length } : next;
}

function eraseBefore(buffer: Buffer): Buffer {
  const { row, col, lines } = buffer;
  if (col > 0) {
    // a step of the indentation goes at once
    const blank = /^ +$/.test(lines[row]!.slice(0, col));
    const size = blank ? ((col - 1) % INDENT.length) + 1 : 1;
    return replaceRange(buffer, [row, col - size], [row, col], '');
  }
  return row === 0 ? buffer : replaceRange(buffer, [row - 1, lines[row - 1]!.length], [row, 0], '');
}

function eraseAfter(buffer: Buffer): Buffer {
  const { row, col, lines } = buffer;
  if (col < lines[row]!.length) return replaceRange(buffer, [row, col], [row, col + 1], '');
  return row === lines.length - 1 ? buffer : replaceRange(buffer, [row, col], [row + 1, 0], '');
}

export function undo(buffer: Buffer): Buffer {
  const last = buffer.past.at(-1);
  if (!last) return buffer;
  const { lines, row, col } = buffer;
  return { ...last, aim: last.col, past: buffer.past.slice(0, -1), future: [{ lines, row, col }, ...buffer.future], typing: false };
}

export function redo(buffer: Buffer): Buffer {
  const [next, ...future] = buffer.future;
  if (!next) return buffer;
  const { lines, row, col } = buffer;
  return { ...next, aim: next.col, past: [...buffer.past, { lines, row, col }], future, typing: false };
}

/** The buffer after a key. `page` is how many lines Page Up and Page Down move. */
export function press(buffer: Buffer, input: string, key: Partial<Key>, page: number): Buffer {
  const { row, col, aim, lines } = buffer;
  if (key.upArrow) return at(buffer, row - 1, row === 0 ? 0 : aim, row === 0 ? 0 : aim);
  if (key.downArrow) return row === lines.length - 1 ? at(buffer, row, Infinity, lines[row]!.length) : at(buffer, row + 1, aim, aim);
  if (key.pageUp) return at(buffer, row - page, aim, aim);
  if (key.pageDown) return at(buffer, row + page, aim, aim);
  if (key.leftArrow) return col === 0 && row > 0 ? at(buffer, row - 1, lines[row - 1]!.length) : at(buffer, row, col - 1);
  if (key.rightArrow) return col === lines[row]!.length && row < lines.length - 1 ? at(buffer, row + 1, 0) : at(buffer, row, col + 1);
  if (key.home) {
    // the start of the text of the line, then the start of the line
    const start = /^ */.exec(lines[row]!)![0].length;
    return at(buffer, row, col === start ? 0 : start);
  }
  if (key.end) return at(buffer, row, lines[row]!.length);
  if (key.ctrl) return input === 'z' ? undo(buffer) : input === 'y' ? redo(buffer) : buffer;
  if (key.meta || key.escape) return buffer;
  if (key.backspace) return eraseBefore(buffer);
  if (key.delete) return eraseAfter(buffer);
  if (key.return) return breakLine(buffer);
  if (key.tab) return key.shift ? buffer : insert(buffer, INDENT);
  return insert(buffer, input);
}

export interface ScreenRow {
  /** The line of the text it is a part of. */
  row: number;
  start: number;
  end: number;
  /** The last part of its line: the cursor may be after its end. */
  last: boolean;
}

/** The rows a text takes on the screen when its long lines are broken. */
export function screenRows(lines: string[], width: number): ScreenRow[] {
  return lines.flatMap((line, row) => {
    const parts = segments(line, width);
    return parts.map((part, i) => ({ row, ...part, last: i === parts.length - 1 }));
  });
}

/** Which of the rows the cursor is on. */
export const rowOfCursor = (rows: ScreenRow[], { row, col }: Buffer) =>
  rows.findIndex(r => r.row === row && col >= r.start && (col < r.end || r.last));

/** The cursor up or down by rows of the screen. */
export function moveRows(buffer: Buffer, width: number, by: number): Buffer {
  const rows = screenRows(buffer.lines, width);
  const from = rowOfCursor(rows, buffer);
  const across = buffer.across ?? buffer.col - rows[from]!.start;
  const to = from + by;
  if (to < 0) return at(buffer, 0, 0);
  if (from === rows.length - 1 && by > 0) return at(buffer, buffer.row, Infinity);
  const target = rows[Math.min(to, rows.length - 1)]!;
  const col = Math.min(target.start + across, target.last ? target.end : target.end - 1);
  return { ...at(buffer, target.row, col), across };
}

/** A new line in a text that is not JSON: as deep as the one before it. */
export const newLine = (buffer: Buffer): Buffer =>
  insert(buffer, `\n${/^ */.exec(buffer.lines[buffer.row]!.slice(0, buffer.col))![0]}`);
