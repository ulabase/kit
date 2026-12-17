/** JSON in colors, a line at a time. */
import { theme } from './theme.js';

/** A part of a line, and how it looks. */
export interface Piece {
  text: string;
  color?: string;
  dim?: boolean;
  bold?: boolean;
  italic?: boolean;
}

const COLORS = theme.json;

/** What a line of JSON is made of. Strings never go on in the next line, so each line stands alone. */
const TOKEN = /"(?:[^"\\]|\\.)*"?|-?\d[\d.eE+-]*|[A-Za-z_$][\w$]*|[{}[\],:]|\s+|./gu;

/** A line of a text being written, in colors. What JSON does not know is in the color of the errors. */
export function colored(line: string): Piece[] {
  return [...line.matchAll(TOKEN)].map(({ 0: text, index }) => {
    if (text.startsWith('"')) {
      const isKey = /^\s*:/.test(line.slice(index + text.length));
      return { text, color: isKey ? COLORS.key : COLORS.string };
    }
    if (/^-?\d/.test(text)) return { text, color: COLORS.number };
    if (/^(true|false|null)$/.test(text)) return { text, color: COLORS.other };
    return /^[{}[\],:\s]/.test(text) ? { text, dim: true } : { text, color: theme.danger };
  });
}

/** The part of a line from a column on, as many columns as fit. */
export function cut(pieces: Piece[], left: number, width: number): Piece[] {
  let start = 0;
  return pieces.flatMap(piece => {
    const text = piece.text.slice(Math.max(0, left - start), Math.max(0, left + width - start));
    start += piece.text.length;
    return text ? [{ ...piece, text }] : [];
  });
}
