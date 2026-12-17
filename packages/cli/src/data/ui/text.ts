/**
 * The texts inside a document, made to be read: their format is recognized from what they hold, and
 * each is drawn as lines of pieces that fit a width.
 */
import { mistakeOf } from './check.js';
import { layOut } from './assist.js';
import { colored } from './json.js';
import type { Piece } from './json.js';
import { theme } from './theme.js';
import { wrapWords } from './wrap.js';

export type Format = 'markdown' | 'html' | 'xml' | 'json' | 'text';

const { key: NAME, string: STRING, number: CODE } = theme.json;

// ── Which format ─────────────────────────────────────────────────────────────

/** Signs of Markdown, and how much each one says. Two points make it Markdown. */
const MARKDOWN: [RegExp, number][] = [
  [/^#{1,6} \S/m, 2],
  [/^ {0,3}```/m, 2],
  [/^\|.*\|\s*\n\|[\s:|-]+\|/m, 2],
  [/^\s*(?:[-*+]|\d+[.)]) \S.*\n(?:.*\n)*?\s*(?:[-*+]|\d+[.)]) \S/m, 1],
  [/\*\*[^\s*][^*\n]*\*\*/, 1],
  [/\[[^\]\n]+\]\([^)\s]+\)/, 1],
  [/(?:^|[\s(])`[^`\n]+`/m, 1],
  [/^> \S/m, 1],
];

/** The format of a text. When the signs are few it is only a text. */
export function formatOf(text: string): Format {
  const inside = text.trim();
  if (/^[{[]/.test(inside) && /["\d\]}]/.test(inside.slice(1)) && mistakeOf(inside) === null) return 'json';
  if (/^<(?:[?!]|[A-Za-z][\w:.-]*[\s/>])/.test(inside) && inside.endsWith('>')) {
    // the first element says it: an XML may have a `<b>` or a `<table>` of its own inside
    const html = /^(?:<!--[^]*?-->\s*|<\?[^>]*>\s*)*<(?:!doctype html|(?:html|head|body|div|p|span|br|table|ul|ol|h[1-6]|a|img|strong|em|section|article)\b(?![:.-]))/i;
    return html.test(inside) && !inside.startsWith('<?xml') ? 'html' : 'xml';
  }
  const points = MARKDOWN.reduce((sum, [sign, worth]) => sum + (sign.test(inside) ? worth : 0), 0);
  return points >= 2 ? 'markdown' : 'text';
}

/** Whether a text is better read out of the JSON: it has more than a line, or is as long as a few. */
export function isLong(text: string): boolean {
  const { length } = text.trim();
  return text.trim().includes('\n') || length > 160 || (length > 60 && /^[<{[]/.test(text.trim()) && formatOf(text) !== 'text');
}

// ── Lines that fit ───────────────────────────────────────────────────────────

/** A line of text safe to print, as long as it was: each control character is a blank. */
export const visibleLine = (line: string) => line.replace(/\p{Cc}/gu, ' ');

const linesIn = (text: string) =>
  text.replace(/^\s*\n|\s+$/g, '').split(/\r\n?|\n/).map(line => visibleLine(line.replace(/\t/g, '  ')));

/** A text as lines that fit a width, drawn for its format. */
export function textLines(text: string, format: Format, width: number): Piece[][] {
  switch (format) {
    case 'json':
      return linesIn(layOut(text)).flatMap(line => wrapWords(colored(line), width, /^ */.exec(line)![0].length + 2));
    case 'xml':
    case 'html':
      return markupLines(text).flatMap(line => wrapWords(line, width, /^ */.exec(line[0]?.text ?? '')![0].length + 2));
    case 'markdown':
      return markdownLines(linesIn(text), width);
    case 'text':
      return linesIn(text).flatMap(line => wrapWords([{ text: line }], width, /^ */.exec(line)![0].length));
  }
}

// ── Markdown ─────────────────────────────────────────────────────────────────

const INLINE =
  /`(?<code>[^`]+)`|\*\*(?<bold>[^\s*](?:.*?[^\s*])?)\*\*|!?\[(?<label>[^\]]+)\]\((?<url>[^)\s]+)[^)]*\)|(?<![\w*])\*(?<italic>[^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/gu;

/** Bold, italic, code and links, without their marks. */
function inline(text: string, look: Omit<Piece, 'text'> = {}): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > at) pieces.push({ ...look, text: text.slice(at, match.index) });
    const { code, bold, label, url, italic } = match.groups!;
    if (code !== undefined) pieces.push({ ...look, text: code, color: CODE });
    else if (bold !== undefined) pieces.push(...inline(bold, { ...look, bold: true }));
    else if (italic !== undefined) pieces.push(...inline(italic, { ...look, italic: true }));
    else {
      pieces.push({ ...look, text: label!, color: NAME });
      if (url !== label) pieces.push({ text: ` (${url})`, dim: true });
    }
    at = match.index + match[0].length;
  }
  if (at < text.length) pieces.push({ ...look, text: text.slice(at) });
  return pieces;
}

function markdownLines(lines: string[], width: number): Piece[][] {
  const out: Piece[][] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (mark && (fence === null || mark.startsWith(fence))) {
      fence = fence === null ? mark : null;
      continue;
    }
    if (fence !== null) {
      out.push(...wrapWords([{ text: `  ${line}`, color: CODE }], width, 2));
      continue;
    }
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    const item = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (heading) out.push(...wrapWords(inline(heading[2]!, { bold: true, color: theme.accent }), width));
    else if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) out.push([{ text: '─'.repeat(Math.min(width, 40)), dim: true }]);
    else if (item) {
      const [, indent = '', bullet = '', box, rest = ''] = item;
      const sign = box !== undefined ? (box === ' ' ? '☐' : '☑') : /^[-*+]$/.test(bullet) ? '•' : bullet;
      const start = `${indent}${sign} `;
      out.push(...wrapWords([{ text: start, color: theme.accent }, ...inline(rest)], width, start.length));
    } else if (quote) out.push(...wrapWords([{ text: '▏ ', dim: true }, ...inline(quote[1]!, { italic: true })], width, 2));
    // the columns of a table line up as they are written
    else if (/^\s*\|/.test(line)) out.push([{ text: line.length > width ? `${line.slice(0, width - 1)}…` : line }]);
    else out.push(...wrapWords(inline(line), width, /^ */.exec(line)![0].length));
  }
  return out;
}

// ── XML and HTML ─────────────────────────────────────────────────────────────

const MARKUP = /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<(?:"[^"]*"|'[^']*'|[^"'>])*>|[^<]+|</g;
const VOID = /^<(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b/i;
const ATTRIBUTE = /(\s+)([^\s=/>]+)(?:(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+))?/g;

/** A tag in colors. What is neither a tag nor a comment is returned as it is. */
function tag(text: string): Piece[] {
  if (/^<[!?]/.test(text)) return [{ text, dim: true }];
  const parts = /^(<\/?)([^\s/>]*)([^]*?)(\/?>)?$/.exec(text);
  if (!parts || !parts[2]) return [{ text }];
  const pieces: Piece[] = [{ text: parts[1]!, dim: true }, { text: parts[2], color: NAME }];
  const rest = parts[3]!;
  let at = 0;
  for (const match of rest.matchAll(ATTRIBUTE)) {
    const [whole, blank, name, equals = '', value = ''] = match;
    if (match.index > at) pieces.push({ text: rest.slice(at, match.index) });
    pieces.push({ text: `${blank}${name}`, color: CODE }, { text: equals, dim: true }, { text: value, color: STRING });
    at = match.index + whole.length;
  }
  if (at < rest.length) pieces.push({ text: rest.slice(at) });
  if (parts[4]) pieces.push({ text: parts[4], dim: true });
  return pieces.filter(piece => piece.text !== '');
}

/** XML laid out again: an element on a line, and one that holds only a text with its text. */
function markupLines(text: string): Piece[][] {
  const tokens = (text.match(MARKUP) ?? []).map(t => visibleLine(t.startsWith('<') ? t.replace(/\s*\n\s*/g, ' ') : t.replace(/\s+/g, ' ').trim())).filter(t => t !== '');
  const opens = (t: string | undefined) => t !== undefined && /^<[^/!?]/.test(t) && !t.endsWith('/>') && !VOID.test(t);
  const closes = (t: string | undefined) => t?.startsWith('</') === true;
  const isText = (t: string | undefined) => t !== undefined && !t.startsWith('<');
  const lines: Piece[][] = [];
  let depth = 0;
  const put = (pieces: Piece[]) => lines.push(depth > 0 ? [{ text: '  '.repeat(depth) }, ...pieces] : pieces);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (opens(token)) {
      const whole = closes(tokens[i + 1]) ? 2 : isText(tokens[i + 1]) && closes(tokens[i + 2]) ? 3 : 0;
      if (whole > 0) {
        put(tokens.slice(i, i + whole).flatMap(t => (isText(t) ? [{ text: t }] : tag(t))));
        i += whole - 1;
      } else {
        put(tag(token));
        depth++;
      }
    } else if (closes(token)) {
      depth = Math.max(0, depth - 1);
      put(tag(token));
    } else put(isText(token) ? [{ text: token }] : tag(token));
  }
  return lines;
}

// ── While it is written ──────────────────────────────────────────────────────

const MARKS = /`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|^\s*(?:[-*+]|\d+[.)])(?=\s)|^\s*>/gu;

/** A line of a text being written, in colors and with all its characters. */
export function coloredText(line: string, format: Format): Piece[] {
  switch (format) {
    case 'json':
      return colored(line);
    case 'xml':
    case 'html':
      return (line.match(MARKUP) ?? []).flatMap(part => (part.startsWith('<') ? tag(part) : [{ text: part }]));
    case 'text':
      return line === '' ? [] : [{ text: line }];
    case 'markdown': {
      if (/^ {0,3}#{1,6}\s/.test(line)) return [{ text: line, color: theme.accent, bold: true }];
      const pieces: Piece[] = [];
      let at = 0;
      for (const { 0: text, index } of line.matchAll(MARKS)) {
        if (index > at) pieces.push({ text: line.slice(at, index) });
        if (text.startsWith('`')) pieces.push({ text, color: CODE });
        else if (text.startsWith('**')) pieces.push({ text, bold: true });
        else pieces.push({ text, color: text.startsWith('[') ? NAME : theme.accent });
        at = index + text.length;
      }
      if (at < line.length) pieces.push({ text: line.slice(at) });
      return pieces;
    }
  }
}

// ── The texts of a document ──────────────────────────────────────────────────

export interface TextField {
  /** As an update names it: `customer.notes`, `lines.0.text`. */
  path: string;
  text: string;
  format: Format;
}

/** The texts of a document, those to read out of the JSON first. */
export function textFields(document: object): TextField[] {
  const found: TextField[] = [];
  const look = (value: unknown, path: string): void => {
    if (typeof value === 'string') found.push({ path, text: value, format: formatOf(value) });
    else if (typeof value === 'object' && value !== null) {
      for (const [name, inner] of Object.entries(value)) {
        // a type such as `$date`, a field of the service, or a name an update cannot point at
        if (/^\$|\.|^$/.test(name) || (path === '' && (name === '_id' || name === '_etag'))) continue;
        look(inner, path === '' ? name : `${path}.${name}`);
      }
    }
  };
  look(document, '');
  return [...found.filter(f => isLong(f.text)), ...found.filter(f => !isLong(f.text))];
}
