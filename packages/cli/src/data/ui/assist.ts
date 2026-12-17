/**
 * What the editor knows of the text: how to lay it out, and which names fit where the cursor is.
 *
 * The names of the fields come from documents of the collection. The operators are those of MongoDB,
 * for an update or for a filter.
 */
import { mistakeOf } from './check.js';
import { INDENT, replaceRange, textOf } from './buffer.js';
import type { Buffer } from './buffer.js';
import { inMongo, inPredicate, predicateMistake, typedIn } from './predicate.js';
import type { Mistake } from './check.js';

/** What is being written: a document, an update of one, or a part of a query. With the fields the collection uses. */
export interface Subject {
  kind: 'document' | 'update' | 'filter' | 'sort' | 'keys';
  /** By path: `customer`, `customer.city`. */
  fields: string[];
  /** It is a permission: it has fields of its own, and a predicate. */
  permission?: boolean;
  /** For a permission, the fields of the users: `@user.email`. */
  userFields?: string[];
}

export interface Suggestion {
  name: string;
  /** What it does, in a few words. */
  about: string;
  /** What to write after the name. The cursor goes where `|` is. */
  value: string;
  /** Inside a text, what to write. The cursor goes where `|` is. */
  write?: string;
}

// ── Layout ───────────────────────────────────────────────────────────────────

const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/gu;

/** A JSON text laid out again, each value written as it was: `1.0` stays `1.0`. */
export function layOut(text: string): string {
  const tokens = text.match(TOKEN) ?? [];
  let out = '';
  let depth = 0;
  const line = () => `\n${INDENT.repeat(depth)}`;
  tokens.forEach((token, i) => {
    const before = tokens[i - 1];
    if (token === '}' || token === ']') {
      depth--;
      out += before === '{' || before === '[' ? token : `${line()}${token}`;
      return;
    }
    if (before === '{' || before === '[' || before === ',') out += line();
    out += token === ':' ? ': ' : token;
    if (token === '{' || token === '[') depth++;
  });
  return out;
}

/** The buffer laid out again, with the cursor on the same character. `null` when the JSON is wrong. */
export function format(buffer: Buffer): Buffer | null {
  const text = textOf(buffer);
  if (mistakeOf(text)) return null;
  const next = layOut(text);
  if (next === text) return buffer;

  // the characters before the cursor, the blanks between the values left out
  const solid = (part: string) => (part.match(TOKEN) ?? []).join('').length;
  const upTo = solid([...buffer.lines.slice(0, buffer.row), buffer.lines[buffer.row]!.slice(0, buffer.col)].join('\n'));
  let offset = 0;
  while (offset < next.length && solid(next.slice(0, offset)) < upTo) offset++;
  const end = buffer.lines.length - 1;
  const changed = replaceRange(buffer, [0, 0], [end, buffer.lines[end]!.length], next);
  const lines = next.slice(0, offset).split('\n');
  const col = lines.at(-1)!.length;
  return { ...changed, row: lines.length - 1, col, aim: col };
}

// ── Where the cursor is ──────────────────────────────────────────────────────

interface Place {
  /** The names of the fields around, from the outside: `["$push", "tags"]`. */
  path: string[];
  /** The text begins with an array: for an update, a pipeline. */
  inArray: boolean;
  /** The names already in this object. */
  taken: Set<string>;
  /** What is typed of the name, and the columns it takes on the line, its quotes included. */
  typed: string;
  from: number;
  to: number;
  /** There is already a colon after the name. */
  hasValue: boolean;
}

interface Level {
  array: boolean;
  /** Waits for a name: at the start of an object, or after a comma. */
  wantsName: boolean;
  name: string | null;
  names: string[];
}

const PIECE = /"(?:[^"\\\n]|\\.)*"?|[{}[\],:]|[^\s{}[\],:"]+/gu;

const nameIn = (token: string) => (token.startsWith('"') ? token.slice(1).replace(/"$/, '') : token);

function walk(text: string, levels: Level[], onValue?: (token: string, at: number) => void): void {
  for (const { 0: token, index } of text.matchAll(PIECE)) {
    const level = levels.at(-1);
    if (onValue && level && !level.array && !level.wantsName && token.startsWith('"')) onValue(token, index);
    if (token === '{' || token === '[') levels.push({ array: token === '[', wantsName: token === '{', name: null, names: [] });
    else if (token === '}' || token === ']') levels.pop();
    else if (!level) continue;
    else if (token === ',') {
      level.wantsName = !level.array;
      level.name = null;
    } else if (token === ':') level.wantsName = false;
    else if (level.wantsName && level.name === null) {
      level.name = nameIn(token);
      level.names.push(level.name);
    }
  }
}

/** The names that follow in the object the cursor is in. */
function namesAfter(text: string): string[] {
  const names: string[] = [];
  let depth = 0;
  for (const match of text.matchAll(PIECE)) {
    const [token] = match;
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') {
      if (depth-- === 0) break;
    } else if (depth === 0 && token.startsWith('"') && /^\s*:/.test(text.slice(match.index + token.length))) names.push(nameIn(token));
  }
  return names;
}

/** Where a name is being written, or could be. `null` when the cursor is anywhere else. */
export function placeOf({ lines, row, col }: Buffer): Place | null {
  const line = lines[row]!;
  let from = col;
  let to = col;
  for (const match of line.matchAll(PIECE)) {
    const [token] = match;
    const end = match.index + token.length;
    if (/^[{}[\],:]/.test(token) || match.index >= col) continue;
    const closed = /^".*[^\\]?"$/.test(token) && token.length > 1;
    if (col < end || (col === end && !closed)) {
      from = match.index;
      // quotes not closed run to the end of the line: only what is before the cursor is the name
      to = closed ? end : token.startsWith('"') ? col : end;
    }
  }

  const levels: Level[] = [];
  walk([...lines.slice(0, row), line.slice(0, from)].join('\n'), levels);
  const level = levels.at(-1);
  if (!level || level.array || !level.wantsName || level.name !== null) return null;

  const rest = [line.slice(to), ...lines.slice(row + 1)].join('\n');
  return {
    path: levels.slice(0, -1).flatMap(l => (l.name === null ? [] : [l.name])),
    inArray: levels[0]!.array,
    taken: new Set([...level.names, ...namesAfter(rest)]),
    typed: nameIn(line.slice(from, Math.min(col, to))),
    from,
    to,
    hasValue: /^\s*:/.test(rest),
  };
}

// ── The predicate of a permission ────────────────────────────────────────────

/** A text of the JSON, inside its quotes. */
interface Inside {
  /** The fields it is in: `mongo.readFilter.owner`. */
  path: string;
  row: number;
  /** Where each of its characters is on the line, and where it ends. */
  cols: number[];
  text: string;
}

function textsOf(lines: string[]): Inside[] {
  const all = lines.join('\n');
  const levels: Level[] = [];
  const found: Inside[] = [];
  walk(all, levels, (token, index) => {
    const before = all.slice(0, index);
    const start = index - (before.lastIndexOf('\n') + 1);
    const closed = token.length > 1 && /(?:^|[^\\])(?:\\\\)*"$/.test(token.slice(1));
    const end = closed ? token.length - 1 : token.length;
    const cols: number[] = [];
    let text = '';
    for (let i = 1; i < end; i++) {
      cols.push(start + i);
      // `\"` is one character of the text
      if (token[i] === '\\' && i + 1 < end) i++;
      text += token[i];
    }
    const path = levels.flatMap(l => (l.name === null ? [] : [l.name])).join('.');
    found.push({ path, row: before.split('\n').length - 1, cols: [...cols, start + end], text });
  });
  return found;
}

/** The predicate in the text of a permission, or in what a patch sets. */
export const predicateOf = ({ lines }: Pick<Buffer, 'lines'>): Inside | null =>
  textsOf(lines).findLast(t => /^(\$set\.)?predicate$/.test(t.path)) ?? null;

/** The text of a permission the cursor is in, when it takes predicates or variables. */
function cursorIn(buffer: Buffer): { inside: Inside; at: number; kind: 'predicate' | 'mongo' } | null {
  const inside = textsOf(buffer.lines).find(t => t.row === buffer.row && t.cols.includes(buffer.col));
  const kind = /^(?:\$set\.)?(predicate$|mongo\.)/.exec(inside?.path ?? '')?.[1];
  if (!kind || !inside) return null;
  return { inside, at: inside.cols.indexOf(buffer.col), kind: kind === 'predicate' ? 'predicate' : 'mongo' };
}

/** The first mistake that can be seen in the predicate, where it is in the text. */
export function mistakeInPredicate(buffer: Pick<Buffer, 'lines'>): Mistake | null {
  const predicate = predicateOf(buffer);
  if (!predicate) return null;
  const { row, cols, text } = predicate;
  const mistake = text.trim() === '' ? { message: 'it is empty', at: 0 } : predicateMistake(text);
  return mistake && { message: `in the predicate, ${mistake.message}`, row, col: cols[mistake.at]! };
}

// ── What fits there ──────────────────────────────────────────────────────────

const operators = (all: Record<string, [about: string, value: string]>): Suggestion[] =>
  Object.entries(all).map(([name, [about, value]]) => ({ name, about, value }));

const UPDATE = operators({
  $set: ['sets fields', '{|}'],
  $unset: ['removes fields', '{|}'],
  $inc: ['adds to a number', '{|}'],
  $push: ['adds to an array', '{|}'],
  $addToSet: ['adds to an array what is not in it', '{|}'],
  $pull: ['removes from an array what matches', '{|}'],
  $pop: ['removes the last of an array, or the first', '{|}'],
  $mul: ['multiplies a number', '{|}'],
  $min: ['sets a value if it is lower', '{|}'],
  $max: ['sets a value if it is higher', '{|}'],
  $rename: ['renames fields', '{|}'],
  $currentDate: ['sets the current date', '{|}'],
  $pullAll: ['removes these values from an array', '{|}'],
});

const STAGES = operators({
  $set: ['sets fields', '{|}'],
  $unset: ['removes fields', '[|]'],
  $project: ['keeps only some fields', '{|}'],
  $replaceWith: ['puts another document in its place', '{|}'],
});

const EACH = operators({ $each: ['many values at once', '[|]'] });

const PUSH = [
  ...EACH,
  ...operators({
    $position: ['where in the array', '|'],
    $slice: ['how many to keep', '|'],
    $sort: ['in which order', '|'],
  }),
];

const QUERY = operators({
  $eq: ['equal to', '|'],
  $ne: ['different from', '|'],
  $gt: ['greater than', '|'],
  $gte: ['greater than or equal to', '|'],
  $lt: ['less than', '|'],
  $lte: ['less than or equal to', '|'],
  $in: ['one of these', '[|]'],
  $nin: ['none of these', '[|]'],
  $exists: ['is there, or is not', '|'],
  $regex: ['matches a pattern', '"|"'],
});

/** In a filter: what puts conditions together, and what more a field can be asked. */
const LOGIC = operators({
  $and: ['all of these conditions', '[{|}]'],
  $or: ['at least one of these conditions', '[{|}]'],
  $nor: ['none of these conditions', '[{|}]'],
});

const FIELD_QUERY = [
  ...QUERY,
  ...operators({
    $not: ['the opposite of a condition', '{|}'],
    $elemMatch: ['an item of the array matches', '{|}'],
    $all: ['an array with all of these', '[|]'],
    $size: ['an array as long as', '|'],
  }),
];

/** In the filters of a permission, what comes with the request. */
const FROM_REQUEST = operators({
  $ifvar: ['[variable, if it is there, else]', '["|"]'],
  $var: ['a parameter of the query, read as JSON', '"|"'],
});

const TYPES = operators({
  $date: ['a date', '"|"'],
  $oid: ['an ObjectId', '"|"'],
  $numberDecimal: ['a decimal number', '"|"'],
  $numberLong: ['a long integer', '"|"'],
});

/** What an operator takes for each field, when it is always the same shape. */
const VALUES: Record<string, string> = { $unset: '""|', $pop: '1|', $currentDate: 'true|', $rename: '"|"', $pullAll: '[|]' };

const fields = (names: string[], value = '|'): Suggestion[] => names.map(name => ({ name, about: '', value }));

/** The fields of a permission, by the object they are in. */
const PERMISSION: Record<string, Suggestion[]> = {
  '': operators({
    roles: ['whom it is for', '["|"]'],
    predicate: ['which requests it allows', '"|"'],
    priority: ['the higher ones are tried first', '100|'],
    mongo: ['limits on the data', '{|}'],
    apiKeys: ['for /keys: which keys may be issued', '{|}'],
  }),
  mongo: operators({
    readFilter: ['limits the documents a read returns', '{|}'],
    writeFilter: ['limits the documents a write may touch', '{|}'],
    mergeRequest: ['fields added to every document written', '{|}'],
    projectResponse: ['fields hidden (0) or kept (1) in the answers', '{|}'],
    sort: ['the order of the reads', '{|}'],
    allowFilter: ['a read may send its own filter and sort', 'true|'],
    allowManagementRequests: ['may create and delete collections and indexes', 'true|'],
    allowBulkPatch: ['a PATCH may change many documents at once', 'true|'],
    allowBulkDelete: ['a DELETE may remove many documents at once', 'true|'],
    allowWriteMode: ['may choose ?wm=upsert and insert', 'true|'],
  }),
  apiKeys: operators({
    roles: ['the roles a key may have', '["|"]'],
    'max-expires-in-days': ['the longest life of a key', '90|'],
    'max-keys-per-user': ['how many keys a user may hold', '5|'],
  }),
};

/** Those of a permission first, with what they do. */
function ofPermission(subject: Subject, path: string[], others: Suggestion[]): Suggestion[] {
  const own = (subject.permission && PERMISSION[path.join('.')]) || [];
  return [...own, ...others.filter(s => !own.some(o => o.name === s.name))];
}

/** The fields directly inside a path. */
function inside(all: string[], path: string[]): string[] {
  const prefix = path.map(name => `${name}.`).join('');
  return all.filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length)).filter(f => !f.includes('.'));
}

function fitting(subject: Subject, { path, inArray, taken }: Place): Suggestion[] {
  const [first = '', ...more] = path;
  // the filters of a permission: the fields are of the collections it is about, so they are not known
  const [block, filter, ...below] = first === '$set' ? more : path;
  if (subject.permission && block === 'mongo' && /^(readFilter|writeFilter)$/.test(filter ?? '')) {
    const field = below.filter(name => !LOGIC.some(o => o.name === name) && name !== '$not');
    return field.length === 0 ? [...LOGIC, ...FROM_REQUEST] : [...FIELD_QUERY, ...FROM_REQUEST];
  }
  // `{"$date": …}` is a value with nothing else in it
  const types = taken.size === 0 ? TYPES : [];
  if (subject.kind === 'sort') return path.length === 0 ? fields(['_id', ...subject.fields], '|1') : [];
  if (subject.kind === 'keys') return path.length === 0 ? fields(subject.fields, '1|') : [];
  if (subject.kind === 'filter') {
    const at = path.filter(name => !LOGIC.some(o => o.name === name) && name !== '$not');
    if (at.length === 0) return [...fields(['_id', ...subject.fields]), ...LOGIC];
    if (at.at(-1) === '$elemMatch') {
      const parent = at.filter(name => name !== '$elemMatch').flatMap(name => name.split('.'));
      return [...fields(inside(subject.fields, parent)), ...FIELD_QUERY];
    }
    return at.at(-1)!.startsWith('$') ? types : [...FIELD_QUERY, ...types];
  }
  if (subject.kind === 'update') {
    if (inArray) return path.length === 0 ? STAGES : fields(subject.fields);
    if (path.length === 0) return [...UPDATE, ...ofPermission(subject, path, fields(subject.fields))];
    if (first === '$set' && subject.permission && PERMISSION[more.join('.')]) return ofPermission(subject, more, fields(inside(subject.fields, more)));
    if (UPDATE.some(o => o.name === first)) {
      if (more.length === 0) return fields(subject.fields, VALUES[first]);
      if (more.length === 1 && first === '$push') return [...PUSH, ...fields(inside(subject.fields, more))];
      if (more.length === 1 && first === '$addToSet') return [...EACH, ...fields(inside(subject.fields, more))];
      if (first === '$pull') return [...fields(inside(subject.fields, more)), ...QUERY];
      return [...fields(inside(subject.fields, more.flatMap(name => name.split('.')))), ...types];
    }
  }
  const names = ofPermission(subject, path, fields(inside(subject.fields, path.flatMap(name => name.split('.')))));
  return path.length === 0 ? names : [...names, ...types];
}

/** The names that fit at the cursor, the best first. None when no name goes there. */
export function suggest(buffer: Buffer, subject: Subject): Suggestion[] {
  const here = subject.permission ? cursorIn(buffer) : null;
  if (here) return (here.kind === 'predicate' ? inPredicate : inMongo)(here.inside.text, here.at, subject.userFields);
  const place = placeOf(buffer);
  if (!place) return [];
  const typed = place.typed.toLowerCase();
  const free = fitting(subject, place).filter(s => !place.taken.has(s.name));
  const starts = free.filter(s => s.name.toLowerCase().startsWith(typed));
  const holds = typed === '' ? [] : free.filter(s => !starts.includes(s) && s.name.toLowerCase().includes(typed));
  const found = [...starts, ...holds];
  // nothing to say on a name that is whole already
  return found.length === 1 && found[0]!.name === place.typed && place.hasValue ? [] : found;
}

/** Writes a suggestion where the name is, with what goes after it. */
export function accept(buffer: Buffer, { name, value, write }: Suggestion): Buffer {
  if (write !== undefined) {
    const here = cursorIn(buffer);
    if (!here) return buffer;
    const { row, col } = buffer;
    const [head = '', tail = ''] = write.split('|');
    const from = here.inside.cols[here.at - typedIn(here.inside.text.slice(0, here.at)).length]!;
    const next = replaceRange(buffer, [row, from], [row, col], head + tail);
    return { ...next, col: from + head.length, aim: from + head.length };
  }
  const place = placeOf(buffer);
  if (!place) return buffer;
  const [before = '', after = ''] = place.hasValue ? [] : value.split('|');
  const text = `${JSON.stringify(name)}${place.hasValue ? '' : `: ${before}`}`;
  const next = replaceRange(buffer, [buffer.row, place.from], [buffer.row, place.to], `${text}${after}`);
  const col = place.from + text.length;
  return { ...next, col, aim: col };
}

/**
 * A key typed in a field of one line that holds a JSON object: a bracket comes with the one that closes
 * it, and the closing one typed goes over the one that is there. In a blank field the braces come with
 * the first letter. `null` when the key is like any other.
 */
export function braces(value: string, cursor: number, input: string): { value: string; cursor: number } | null {
  if (value.trim() === '' && /^["\w$]/.test(input)) return { value: `{${input}}`, cursor: 1 + input.length };

  const after = value.slice(cursor);
  // a letter or two may come together with the bracket, over a slow connection
  if (/^[{[]["\w$]*$/.test(input) && /^\s*([}\],]|$)/.test(after)) {
    const close = input.startsWith('{') ? '}' : ']';
    return { value: `${value.slice(0, cursor)}${input}${close}${after}`, cursor: cursor + input.length };
  }
  // only when nothing is left to close: else this one is needed
  if ((input === '}' || input === ']') && after.startsWith(input) && !mistakeOf(value)) return { value, cursor: cursor + 1 };
  return null;
}

/** The paths of the fields some documents use, in the order they come. Those of the service are left out. */
export function fieldsOf(documents: unknown[]): string[] {
  const found = new Set<string>();
  const look = (value: unknown, prefix: string): void => {
    if (Array.isArray(value)) {
      value.forEach(item => look(item, prefix));
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    for (const [name, inner] of Object.entries(value)) {
      // `$oid` and the like are types, and `rawJSON` is a number kept as it was written
      if (name.startsWith('$') || name === 'rawJSON' || (prefix === '' && (name === '_id' || name === '_etag'))) continue;
      found.add(`${prefix}${name}`);
      look(inner, `${prefix}${name}.`);
    }
  };
  documents.forEach(document => look(document, ''));
  return [...found];
}
