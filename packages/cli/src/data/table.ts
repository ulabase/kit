/**
 * Documents as a table: their fields become columns, as wide as what they hold.
 *
 * A collection has no fixed fields, so the columns come from the documents on the page. A field
 * inside another has its path as title, `customer.city`.
 */
import type { Document } from './collections.js';
import { plain } from './output.js';

export interface TableColumn {
  title: string;
  width: number;
  /** Numbers line up on the right. */
  right: boolean;
}

export interface Table {
  columns: TableColumn[];
  /** The cells of each document, one for each column, not cut to its width. */
  rows: string[][];
  /** The fields of the documents, the id left out, and which ones are shown: from 0, the end excluded. */
  fields: number;
  from: number;
  to: number;
}

const GAP = 2;
const MAX_WIDTH = 40;
/** A last column narrower than this says nothing. */
const MIN_WIDTH = 8;

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The types JSON does not have, which the service writes as an object with one `$` key: an ObjectId,
 * a date, a number of a given kind. `null` for anything else.
 */
export function typedValue(value: unknown): { type: string; text: string } | null {
  if (!isObject(value)) return null;
  const [key, ...more] = Object.keys(value);
  if (!key?.startsWith('$') || more.length > 0) return null;
  const held = value[key];
  if (key === '$oid') return { type: 'ObjectId', text: String(held) };
  if (key === '$date') {
    const date = new Date(isObject(held) ? Number(held['$numberLong']) : (held as string | number));
    return { type: 'ISODate', text: Number.isNaN(date.getTime()) ? JSON.stringify(held) : date.toISOString() };
  }
  if (key.startsWith('$number')) return { type: key.slice(1), text: String(held) };
  return null;
}

/** A value in a cell. */
export function cellOf(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return plain(value);
  const typed = typedValue(value);
  // to the second: the rest of a date is in the document
  if (typed?.type === 'ISODate') return typed.text.replace('T', ' ').replace(/\.\d+Z$/, '');
  if (typed) return typed.text;
  if (Array.isArray(value)) {
    return value.some(item => Array.isArray(item) || (isObject(item) && !typedValue(item)))
      ? `[${value.length} ${value.length === 1 ? 'item' : 'items'}]`
      : value.map(cellOf).join(', ');
  }
  return JSON.stringify(value);
}

const isNumber = (value: unknown) => typeof value === 'number' || typedValue(value)?.type.startsWith('number') === true;

/** The fields of a document by path, those of an inner document beside the others. */
function flatten(fields: Fields, prefix = ''): Fields {
  return Object.assign(
    {},
    ...Object.entries(fields).map(([name, value]) => {
      const path = `${prefix}${name}`;
      const inner = isObject(value) && !typedValue(value) && Object.keys(value).length > 0;
      return inner ? flatten(value, `${path}.`) : { [path]: value };
    })
  ) as Fields;
}

/** The end of an ObjectId, which is what tells two of them apart: `…9d3a7e10`. Any other id is whole. */
const shortId = (id: unknown) => (typedValue(id)?.type === 'ObjectId' ? `…${cellOf(id).slice(-8)}` : cellOf(id));

/**
 * The table of these documents in a width: the id, then the fields from the one at `from`, as many
 * as fit. With `short` an ObjectId shows its end only, where the whole id is elsewhere.
 */
export function tableOf(docs: Document[], width: number, from = 0, short = false): Table {
  const flat = docs.map(({ _id, _etag, ...fields }) => ({
    id: short ? shortId(_id) : cellOf(_id),
    fields: flatten(fields),
  }));
  const names = [...new Set(flat.flatMap(doc => Object.keys(doc.fields)))];
  const start = Math.max(0, Math.min(from, names.length - 1));

  const widest = (title: string, cells: string[]) =>
    Math.min(MAX_WIDTH, Math.max(title.length, ...cells.map(cell => cell.length)));

  const ids = flat.map(doc => doc.id);
  const columns: TableColumn[] = [{ title: '_id', width: widest('_id', ids), right: false }];
  const cells: string[][] = [ids];
  let left = width - columns[0]!.width;
  let to = start;

  for (const name of names.slice(start)) {
    const values = flat.map(doc => doc.fields[name]);
    const texts = values.map(cellOf);
    const wanted = widest(plain(name), texts);
    const room = left - GAP;
    // the first field is always there; another one is cut only if enough of it stays
    if (room < wanted && room < MIN_WIDTH && to > start) break;
    const given = Math.max(1, Math.min(wanted, room));
    const present = values.filter(value => value !== undefined && value !== null);
    columns.push({ title: plain(name), width: given, right: present.length > 0 && present.every(isNumber) });
    cells.push(texts);
    left -= given + GAP;
    to++;
    if (given < wanted) break;
  }

  return { columns, rows: docs.map((_, i) => cells.map(column => column[i]!)), fields: names.length, from: start, to };
}

/** A text in a column: cut with an ellipsis when it is longer, filled when it is shorter. */
export function fit(text: string, width: number, right = false): string {
  if (text.length > width) return `${text.slice(0, width - 1)}…`;
  return right ? text.padStart(width) : text.padEnd(width);
}

/** A row of the table on one line. */
export function lineOf(cells: string[], columns: TableColumn[]): string {
  return columns.map((column, i) => fit(cells[i] ?? '', column.width, column.right)).join(' '.repeat(GAP));
}
