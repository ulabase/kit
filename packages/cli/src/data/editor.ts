/**
 * Writing a document in the editor of the user, for the commands, as `git commit` does with its message: a file is
 * opened, and what is in it when the editor closes is sent.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { AuthConfig } from '@ulabase/kit';
import { explain, isApiError } from './api.js';
import { CliError } from './app.js';
import type { Document } from './collections.js';
import { rulesOf } from './special.js';
import {
  createDocument,
  parseDocument,
  parseUpdate,
  patchDocument,
  readDocument,
  replaceDocument,
} from './documents.js';

/** Opens a file in the editor, and returns when the user closes it. */
export type OpenEditor = (file: string) => Promise<void>;

const onPath = (command: string) =>
  (process.env['PATH'] ?? '').split(delimiter).some(folder => folder !== '' && existsSync(join(folder, command)));

/**
 * The editor when the user names none. `vi` comes after Vim: on many Linux systems it is a reduced Vim
 * that has no syntax highlighting, also where the whole one is installed.
 */
export function defaultEditor(platform: NodeJS.Platform = process.platform, has: (command: string) => boolean = onPath): string {
  if (platform === 'win32') return 'notepad';
  return ['nvim', 'vim', 'vi', 'nano'].find(has) ?? 'vi';
}

const openSystemEditor: OpenEditor = file =>
  new Promise((closed, failed) => {
    const editor = process.env['VISUAL']?.trim() || process.env['EDITOR']?.trim() || defaultEditor();
    // through the shell: the variable may hold options too, such as `code --wait`
    const child = spawn(`${editor} "${file}"`, { shell: true, stdio: 'inherit' });
    child.on('error', failed);
    child.on('close', code =>
      code === 0 ? closed() : failed(new CliError(`The editor did not close well (${editor}): nothing was sent.`))
    );
  });

/** The lines above the document, which are not part of it. */
const COMMENT = /^(?:\s*\/\/.*(?:\n|$))*/;

const heading = (what: string, notes: string[], error: string | null) =>
  [
    ...(error ? [`ERROR: ${error.replace(/\s+/g, ' ')}`, ''] : []),
    `${what}. Save and quit to send it.`,
    'Quit without changes, or empty the file, to send nothing.',
    ...notes,
  ]
    .map(line => `// ${line}`.trimEnd())
    .join('\n');

interface Writing<Content, Result> {
  /** What is being written, for the line above it. */
  what: string;
  /** Other lines to show above, such as an example. */
  notes?: string[];
  /** The text to start from. */
  initial: string;
  /** Reads what was written. Throws a `CliError` when it cannot be sent. */
  parse: (text: string) => Content;
  send: (content: Content) => Promise<Result>;
  open?: OpenEditor;
}

/**
 * Has the user write a text, and sends it. A text that cannot be sent comes back in the editor, with
 * the reason above it: nothing written is lost. Returns `null` when the user gave up.
 */
export async function editAndSend<Content, Result>(writing: Writing<Content, Result>): Promise<Result | null> {
  const { what, notes = [], initial, parse, send, open = openSystemEditor } = writing;
  // a folder of its own, that only the user can read: the document may be private
  const folder = await mkdtemp(join(tmpdir(), 'document-'));
  // JSON with comments, which the lines above the document are: an editor colors it by this name
  const file = join(folder, 'document.jsonc');
  try {
    let text = initial;
    let error: string | null = null;
    for (;;) {
      await writeFile(file, `${heading(what, notes, error)}\n${text}\n`, { mode: 0o600 });
      await open(file);
      const written = (await readFile(file, 'utf8')).replace(COMMENT, '').trim();
      if (!written || written === text.trim()) return null;
      text = written;
      try {
        return await send(parse(text));
      } catch (err) {
        if (err instanceof CliError) error = err.message;
        else if (isApiError(err)) error = explain(err);
        else throw err;
      }
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Has the user change a text in their editor, and returns it. `extension` tells the editor which colors to use. */
export async function editText(text: string, extension: string, open: OpenEditor = openSystemEditor): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'document-'));
  const file = join(folder, `document.${extension}`);
  try {
    await writeFile(file, `${text}\n`, { mode: 0o600 });
    await open(file);
    return (await readFile(file, 'utf8')).replace(/\n$/, '');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export const BLANK = '{\n  \n}';

const asText = (fields: object) => JSON.stringify(fields, null, 2);

/** A document as a text. The `_etag` is the service's to write. */
export const textOfDocument = ({ _etag, ...fields }: Document) => asText(fields);

/** The text a new document starts from. */
export const textOfNew = (collection: string) => {
  const { blank } = rulesOf(collection);
  return blank ? asText(blank) : BLANK;
};

/** A document as a text to replace it with: a field the service hides, such as a password, is there to fill in. */
export const textToReplace = (collection: string, { _id, _etag, ...fields }: Document) =>
  asText({ _id, ...Object.fromEntries((rulesOf(collection).hidden ?? []).map(field => [field, ''])), ...fields });

const notesOf = (hint: string | undefined) => (hint ? [hint] : []);

/** Returns the id of the new document, or `null` when the user gave up. */
export function writeNewDocument(config: AuthConfig, collection: string, open?: OpenEditor): Promise<string | null> {
  return editAndSend({
    what: `New document in ${collection}`,
    notes: notesOf(rulesOf(collection).hint),
    initial: textOfNew(collection),
    parse: parseDocument,
    send: doc => createDocument(config, collection, doc),
    open,
  });
}

/** Opens the whole document, and puts what is written in its place. Returns whether it changed. */
export async function editDocument(config: AuthConfig, collection: string, id: unknown, open?: OpenEditor): Promise<boolean> {
  // read now: what is on the screen may be old, or only some of the fields
  const before = await readDocument(config, collection, id);
  const changed = await editAndSend({
    what: `The whole document, in ${collection}`,
    notes: ['A field you take out is gone.', ...notesOf(rulesOf(collection).hint)],
    initial: textToReplace(collection, before),
    parse: parseDocument,
    send: after => replaceDocument(config, collection, before, after),
    open,
  });
  return changed === true;
}

/** Opens an empty update, with the document above it to look at. Returns whether it was sent. */
export async function writePatch(config: AuthConfig, collection: string, id: unknown, open?: OpenEditor): Promise<boolean> {
  const before = await readDocument(config, collection, id);
  const sent = await editAndSend({
    what: `An update of this document, in ${collection}`,
    notes: [
      ...notesOf(rulesOf(collection).patchHint),
      'Example: {"price": 12, "$inc": {"stock": -1}, "$push": {"tags": "new"}, "$unset": {"old": ""}}',
      '',
      ...textOfDocument(before).split('\n'),
    ],
    initial: BLANK,
    parse: parseUpdate,
    send: async update => {
      await patchDocument(config, collection, before, update);
      return true;
    },
    open,
  });
  return sent === true;
}
