/**
 * A document as lines of colored pieces: indented JSON, with the types JSON does not have written as
 * the MongoDB shell does, `ObjectId("…")`, on the line of their field.
 *
 * A long text is not read well as a JSON string. Unless the JSON itself is asked for, it comes out of it:
 * the name of its field, its format, and under it the text as it is meant to be read.
 */
import { plain } from '../output.js';
import { typedValue } from '../table.js';
import type { Piece } from './json.js';
import { formatOf, isLong, textLines } from './text.js';
import { theme } from './theme.js';
import { wrapWords } from './wrap.js';

const COLORS = theme.json;
const INDENT = '  ';
const BAR = '│ ';

export interface Drawing {
  width: number;
  /** The JSON as it is, the long texts in it. */
  raw?: boolean;
  /** The most lines of each text. The others are counted under it. */
  most?: number;
}

const mark = (text: string): Piece => ({ text, dim: true });

/** A value that fits on the line of its field: anything but an object or an array with something in it. */
function simple(value: unknown): Piece | null {
  const typed = typedValue(value);
  if (typed) {
    return typed.type.startsWith('number')
      ? { text: typed.text, color: COLORS.number }
      : { text: `${typed.type}("${typed.text}")`, color: COLORS.other };
  }
  if (typeof value === 'string') return { text: plain(JSON.stringify(value)), color: COLORS.string };
  if (typeof value === 'number') return { text: String(value), color: COLORS.number };
  if (typeof value !== 'object' || value === null) return { text: String(value), color: COLORS.other };
  if (Object.keys(value).length === 0) return mark(Array.isArray(value) ? '[]' : '{}');
  return null;
}

/** A long text under the name of its field. */
function block(text: string, depth: number, before: Piece[], { width, most = Infinity }: Drawing): Piece[][] {
  const format = formatOf(text);
  const bar = mark(`${INDENT.repeat(depth)}${BAR}`);
  const lines = textLines(text, format, Math.max(10, width - bar.text.length));
  // one line more is shown rather than announced
  const shown = lines.length > most + 1 ? lines.slice(0, most) : lines;
  const left = lines.length - shown.length;
  return [
    [...before, { text: format, dim: true, italic: true }],
    ...shown.map(line => [bar, ...line]),
    ...(left > 0 ? [[bar, { text: `… ${left} more lines`, dim: true, italic: true }]] : []),
  ];
}

function write(value: unknown, depth: number, before: Piece[], after: string, lines: Piece[][], how: Drawing): void {
  const put = (line: Piece[]) => {
    const indent = /^ */.exec(line[0]?.text ?? '')![0].length;
    lines.push(...wrapWords(line, how.width, indent + INDENT.length));
  };
  if (typeof value === 'string' && !how.raw && isLong(value)) {
    lines.push(...block(value, depth, before, how));
    return;
  }
  const one = simple(value);
  if (one) {
    put([...before, one, mark(after)]);
    return;
  }

  if (Array.isArray(value)) {
    // a short list of simple values stays on its line
    const items = value.map(item => (typeof item === 'string' && !how.raw && isLong(item) ? null : simple(item)));
    if (items.every(item => item !== null)) {
      const line = [...before, mark('['), ...items.flatMap((item, i) => (i ? [mark(', '), item] : [item])), mark(`]${after}`)];
      if (line.reduce((length, piece) => length + piece.text.length, 0) <= how.width) {
        lines.push(line);
        return;
      }
    }
  }

  const isArray = Array.isArray(value);
  const entries = Object.entries(value as object);
  const inner = INDENT.repeat(depth + 1);
  lines.push([...before, mark(isArray ? '[' : '{')]);
  entries.forEach(([name, item], i) => {
    const start = isArray
      ? [mark(inner)]
      : [mark(inner), { text: plain(JSON.stringify(name)), color: COLORS.key }, mark(': ')];
    write(item, depth + 1, start, i < entries.length - 1 ? ',' : '', lines, how);
  });
  lines.push([mark(`${INDENT.repeat(depth)}${isArray ? ']' : '}'}${after}`)]);
}

export function documentLines(document: unknown, how: Drawing): Piece[][] {
  const lines: Piece[][] = [];
  write(document, 0, [], '', lines, how);
  return lines;
}
