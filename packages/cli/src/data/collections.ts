/**
 * The data of the service: its collections and their documents.
 *
 * The app is connected as an administrator of the service, so nothing on the service limits what it
 * reads and writes. Those of the platform have rules of their own: see `special.ts`.
 */
import type { AuthConfig } from '@ulabase/kit';
import { CliError } from './app.js';
import { inOrder } from './special.js';
import { call, isApiError } from './api.js';

/** A document as the service returns it, in MongoDB Extended JSON. */
export type Document = { _id: unknown } & Record<string, unknown>;

/** The most documents the service returns in a page. */
export const MAX_PAGE = 100;

/** The collections of the app, by name, then those of the platform. `_constraints` and the like are its own business. */
export async function listCollections(config: AuthConfig): Promise<string[]> {
  const names: string[] = [];
  for (let page = 1; ; page++) {
    const found = (await (await call(config, `/?pagesize=${MAX_PAGE}&page=${page}`)).json()) as string[];
    names.push(...found);
    if (found.length < MAX_PAGE) break;
  }
  return inOrder(names.filter(name => !name.startsWith('_')));
}

export async function createCollection(config: AuthConfig, name: string): Promise<void> {
  if (!name || /[/\\$?#%\s]/.test(name)) {
    throw new CliError('A name has no spaces and none of / \\ $ ? # %.');
  }
  // the service answers the same request on a collection that exists by replacing its settings
  if ((await listCollections(config)).includes(name)) {
    throw new CliError(`The collection ${name} already exists.`);
  }
  try {
    await call(config, `/${encodeURIComponent(name)}`, { method: 'PUT', body: '{}' });
  } catch (err) {
    // a name the platform keeps for itself: the service says why
    if (isApiError(err) && err.status === 400) throw new CliError(err.message);
    throw err;
  }
}

/** What to read of a collection: each part a JSON document as MongoDB takes it, or empty. */
export interface Query {
  /** Which documents: `{"city": "Rome"}`. */
  filter: string;
  /** In which order: `{"total": -1}`. Without it, the newest first. */
  sort: string;
  /** Which fields: `{"title": 1}` for that one, `{"notes": 0}` for all the others. */
  keys: string;
}

export const EVERYTHING: Query = { filter: '', sort: '', keys: '' };

/** A JSON object as it was typed, checked before it is sent. Nothing typed is nothing. */
function parsePart(name: string, example: string, text: string): Record<string, unknown> | null {
  if (!text.trim()) return null;
  let value: unknown = null;
  try {
    value = JSON.parse(text);
  } catch {
    // the sentence below
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CliError(`${name} takes a JSON document, such as ${example}.`);
  }
  return value as Record<string, unknown>;
}

/** A query as it was typed. */
export function parseQuery(typed: Query): Query {
  parsePart('Filter', '{"city": "Rome"}', typed.filter);
  parsePart('Sort', '{"total": -1}', typed.sort);
  const keys = parsePart('Keys', '{"title": 1}', typed.keys);
  const off = (value: unknown) => value === 0 || value === false;
  if (keys && off(keys['_id'])) {
    throw new CliError('Keys cannot leave out the _id: the app needs it to open and change a document.');
  }
  return { filter: typed.filter.trim(), sort: typed.sort.trim(), keys: typed.keys.trim() };
}

/**
 * The projection to send. The `_etag` always comes too: it is what stops a deletion of a document
 * somebody else has changed.
 */
function withEtag(keys: string): string {
  const { _etag, ...fields } = JSON.parse(keys) as Record<string, unknown>;
  const names = Object.entries(fields).filter(([name]) => name !== '_id');
  const picks = names.length === 0 ? Object.hasOwn(fields, '_id') : names.some(([, value]) => value !== 0 && value !== false);
  return JSON.stringify(picks ? { ...fields, _etag: 1 } : fields);
}

/**
 * The order to send. Among documents with the same value the order may change from a page to the next,
 * and one would be seen twice and another never: the `_id` decides, the newest first as without a sort.
 */
function withId(sort: string): string {
  const names = Object.keys(JSON.parse(sort) as object);
  if (names.length === 0 || names.includes('_id')) return sort;
  // in the text: an object would put a name such as "2024" before the others
  return sort.replace(/,?\s*\}\s*$/, ',"_id":-1}');
}

/** The documents of a collection, or only those that match the filter. */
export async function countDocuments(config: AuthConfig, collection: string, { filter }: Query = EVERYTHING): Promise<number> {
  const params = filter ? `?${new URLSearchParams({ filter })}` : '';
  const res = await call(config, `/${encodeURIComponent(collection)}/_size${params}`);
  return ((await res.json()) as { _size: number })._size;
}

/** A page of documents. The first page is 1. */
export async function listDocuments(
  config: AuthConfig,
  collection: string,
  page: number,
  pageSize: number,
  { filter, sort, keys }: Query = EVERYTHING
): Promise<Document[]> {
  const params = new URLSearchParams({ page: String(page), pagesize: String(Math.min(pageSize, MAX_PAGE)) });
  if (filter) params.set('filter', filter);
  if (sort) params.set('sort', withId(sort));
  if (keys) params.set('keys', withEtag(keys));
  return (await (await call(config, `/${encodeURIComponent(collection)}?${params}`)).json()) as Document[];
}

/** The id of a document on one line: an ObjectId as its 24 characters, any other as JSON. */
export function idOf(doc: Document): string {
  const id = doc._id;
  if (typeof id === 'string') return id;
  if (typeof id === 'object' && id !== null && '$oid' in id) return String(id.$oid);
  return JSON.stringify(id);
}
