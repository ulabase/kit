/**
 * Writing documents: create, replace, patch, delete.
 *
 * A document is written only if it is still the one that was read: each write gives it a new `_etag`,
 * and the service refuses a write made on an old one. Nothing somebody else wrote in the meantime is
 * lost.
 */
import type { AuthConfig } from '@ulabase/kit';
import { CliError } from './app.js';
import { call, isApiError } from './api.js';
import { idOf } from './collections.js';
import type { Document } from './collections.js';
import { checkPredicate } from './services.js';
import { checkPatch, rulesOf } from './special.js';
import { predicateMistake } from './ui/predicate.js';

/** `JSON.parse` with the source of each value, and `JSON.rawJSON`: in Node, not yet in TypeScript. */
const exact = JSON as unknown as {
  parse: (text: string, reviver: (key: string, value: unknown, context: { source?: string }) => unknown) => unknown;
  rawJSON: (text: string) => unknown;
};

/**
 * JSON with its numbers as they are written. JavaScript reads `1.0` as `1` and rounds a long
 * integer: written back, the first would change type in MongoDB, and the second value.
 */
export function parseExact(text: string): unknown {
  return exact.parse(text, (_, value, { source }) =>
    typeof value === 'number' && source !== undefined && JSON.stringify(value) !== source ? exact.rawJSON(source) : value
  );
}

/** A document as it was typed. */
export function parseDocument(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseExact(text);
  } catch (err) {
    throw new CliError(`This is not JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CliError('A document is a JSON object: {"field": "value"}.');
  }
  return value as Record<string, unknown>;
}

const collectionPath = (collection: string) => `/${encodeURIComponent(collection)}`;

/** The address of a document. The type of its id goes with it, when the id alone does not tell. */
export function documentPath(collection: string, id: unknown): string {
  const at = (text: string, type?: string) =>
    `${collectionPath(collection)}/${encodeURIComponent(text)}${type ? `?id_type=${type}` : ''}`;

  // `*` is every document of the collection
  if (typeof id === 'string' && id !== '' && id !== '*') return at(id, /^[0-9a-f]{24}$/i.test(id) ? 'STRING' : undefined);
  if (typeof id === 'number') return at(String(id), 'NUMBER');
  if (typeof id === 'boolean') return at(String(id), 'BOOLEAN');
  if (typeof id === 'object' && id !== null) {
    if ('$oid' in id) return at(String(id.$oid));
    if ('$date' in id && typeof id.$date === 'number') return at(String(id.$date), 'DATE');
  }
  throw new CliError(`A document with the id ${JSON.stringify(id)} cannot be changed from here.`);
}

/** The options of a write that must find the document as it was read. */
function unchanged(path: string, etag: unknown): { path: string; headers: Record<string, string> } {
  // a document written by other means than the service has none: there is nothing to compare
  if (typeof etag !== 'object' || etag === null || !('$oid' in etag)) return { path, headers: {} };
  return { path: `${path}${path.includes('?') ? '&' : '?'}checkEtag`, headers: { 'If-Match': String(etag.$oid) } };
}

/**
 * The document to compare a write with, when the new one comes from a file: the `_etag` in the file
 * tells which version its author read, maybe long before. Without one it is the version of now.
 */
export function asRead(now: Document, typed: Record<string, unknown>): Document {
  const etag = typed['_etag'];
  return typeof etag === 'object' && etag !== null && '$oid' in etag ? { ...now, _etag: etag } : now;
}

/** Refuses what is not done in a collection, with the reason. */
function refuse(why: string | undefined): void {
  if (why !== undefined) throw new CliError(why);
}

/** Refuses a permission whose predicate is wrong. The service would store it, and it would match no request. */
async function refusePredicate(config: AuthConfig, collection: string, predicate: unknown): Promise<void> {
  if (collection !== 'acl' || typeof predicate !== 'string') return;
  let wrong = await checkPredicate(config, predicate);
  if (wrong === undefined) wrong = predicateMistake(predicate)?.message ?? null;
  if (wrong !== null) throw new CliError(`The predicate is wrong: ${wrong}`);
}

/** The document is not any more the one that was read. */
export class ChangedMeanwhile extends CliError {}

/** What a failure means for a document. The others are the same for every call: see `explain`. */
function refused(err: unknown): unknown {
  if (!isApiError(err)) return err;
  if (err.status === 412) return new ChangedMeanwhile('Somebody changed this document in the meantime: read it again.');
  if (err.status === 404) return new CliError('This document is not there any more.');
  return err;
}

/** Creates a document and returns its id. The service gives it one when it has none. */
export async function createDocument(config: AuthConfig, collection: string, doc: Record<string, unknown>): Promise<string> {
  refuse(rulesOf(collection).no?.create);
  const { _etag, ...fields } = doc;
  rulesOf(collection).check?.(fields);
  await refusePredicate(config, collection, fields['predicate']);
  const res = await call(config, collectionPath(collection), { method: 'POST', body: JSON.stringify(fields) });
  const id = new URL(res.headers.get('Location') ?? '', config.apiBaseUrl).pathname.split('/').pop() ?? '';
  return decodeURIComponent(id);
}

/** A document as it is now, its numbers as the service writes them. */
export async function readDocument(config: AuthConfig, collection: string, id: unknown): Promise<Document> {
  try {
    const res = await call(config, documentPath(collection, id));
    return parseDocument(await res.text()) as Document;
  } catch (err) {
    throw refused(err);
  }
}

/** The document an id typed on the command line names: `12` may be a text or a number. */
export async function findDocument(config: AuthConfig, collection: string, typed: string): Promise<Document> {
  const ids: unknown[] = [/^[0-9a-f]{24}$/i.test(typed) ? { $oid: typed } : typed];
  if (/^-?\d+(\.\d+)?$/.test(typed)) ids.push(Number(typed));
  for (const id of ids) {
    try {
      return parseDocument(await (await call(config, documentPath(collection, id))).text()) as Document;
    } catch (err) {
      if (!isApiError(err) || err.status !== 404) throw err;
    }
  }
  throw new CliError(`No document ${typed} in ${collection}.`);
}

/**
 * Puts a document in the place of another, whole: a field that is not in the new one is gone. Returns
 * whether they differ.
 */
export async function replaceDocument(
  config: AuthConfig,
  collection: string,
  before: Document,
  after: Record<string, unknown>
): Promise<boolean> {
  refuse(rulesOf(collection).no?.update);
  const { _etag: _old, ...was } = before;
  const next: Record<string, unknown> = { _id: before._id, ...after };
  const { _etag: _new, ...is } = next;
  if (JSON.stringify(is['_id']) !== JSON.stringify(before._id)) {
    throw new CliError('The _id of a document cannot change.');
  }
  // a field the service hides and that was left blank is not a change
  const { hidden = [], check } = rulesOf(collection);
  const blank = hidden.filter(field => is[field] === '');
  const seen = Object.fromEntries(Object.entries(is).filter(([field]) => !blank.includes(field)));
  if (JSON.stringify(seen) === JSON.stringify(was)) return false;
  check?.(is);
  await refusePredicate(config, collection, is['predicate']);
  const { path, headers } = unchanged(documentPath(collection, before._id), before['_etag']);
  try {
    await call(config, path, { method: 'PUT', headers, body: JSON.stringify(is) });
  } catch (err) {
    throw refused(err);
  }
  return true;
}

/** An update document as it was typed, or a pipeline of update stages. */
export function parseUpdate(text: string): unknown {
  if (text.trim().startsWith('[')) {
    try {
      return parseExact(text);
    } catch (err) {
      throw new CliError(`This is not JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const update = parseDocument(text);
  if (Object.keys(update).length === 0) throw new CliError('This update is empty.');
  return update;
}

/**
 * Applies an update to a document: the fields it names take the new value, and the operators of
 * MongoDB work, such as `$inc`, `$push` and `$unset`. The other fields stay.
 */
export async function patchDocument(
  config: AuthConfig,
  collection: string,
  before: Document,
  update: unknown
): Promise<void> {
  refuse(rulesOf(collection).no?.patch);
  const set = checkPatch(collection, update);
  await refusePredicate(config, collection, set['predicate']);
  const { path, headers } = unchanged(documentPath(collection, before._id), before['_etag']);
  try {
    await call(config, path, { method: 'PATCH', headers, body: JSON.stringify(update) });
  } catch (err) {
    throw refused(err);
  }
}

export async function deleteDocument(config: AuthConfig, collection: string, doc: Document): Promise<void> {
  refuse(rulesOf(collection).no?.delete);
  rulesOf(collection).checkDelete?.(doc);
  // a file has it among its metadata
  const etag = doc['_etag'] ?? (doc['metadata'] as { _etag?: unknown } | undefined)?._etag;
  const { path, headers } = unchanged(documentPath(collection, doc._id), etag);
  try {
    await call(config, path, { method: 'DELETE', headers });
  } catch (err) {
    const cause = refused(err);
    throw cause instanceof CliError ? new CliError(`${idOf(doc)}: ${cause.message}`) : cause;
  }
}
