/**
 * `ulabase data`: the data of a service. Alone it opens the screens; with an action it does one thing,
 * for a script. To add an action, write its entry in `actions`: the help and the parsing follow.
 */
import { resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import type { AuthConfig } from '@ulabase/kit';
import { ENVIRONMENTS_FILE, readEnvironments } from '../environments.js';
import { DEFAULT_ENV } from '../setup.js';
import { COMMAND, CliError } from './app.js';
import { explain, isApiError } from './api.js';
import { listCollections, listDocuments, parseQuery } from './collections.js';
import {
  asRead,
  createDocument,
  deleteDocument,
  findDocument,
  parseDocument,
  parseUpdate,
  patchDocument,
  replaceDocument,
} from './documents.js';
import { editDocument, writeNewDocument, writePatch } from './editor.js';
import { info, printJson, printTable } from './output.js';
import { confirm } from './prompt.js';
import { connect, listServices, pick, storedAccess } from './services.js';
import { rulesOf } from './special.js';
import { lineOf, tableOf } from './table.js';

interface Flags {
  json: boolean;
  /** The service, when it was named. */
  srv: string | undefined;
  api: string;
  /** The page of a list that has many. The first is 1. */
  page: number;
  /** Parts of a query in JSON, as they were typed. Empty: without it. */
  filter: string;
  sort: string;
  keys: string;
  /** Delete without asking. */
  yes: boolean;
}

interface Action {
  /** What follows the name of the action in the help, such as `<collection>`. */
  args: string;
  summary: string;
  run: (args: string[], flags: Flags) => Promise<void>;
}

/** An action used the wrong way: exit code 2, as shells do. */
const usage = (action: string) => new CliError(`Usage: ${COMMAND} ${action} ${actions[action]!.args}`, 2);

/** The service the action is about, and its id. */
async function open({ srv, api }: Flags): Promise<{ id: string; config: AuthConfig }> {
  const { services } = await listServices(storedAccess(api));
  const service = pick(services, srv);
  return { id: service._id, config: await connect(service) };
}

/** Refuses what is not done in a collection, before an editor opens for nothing. */
function refuse(collection: string, what: 'create' | 'update' | 'patch'): void {
  const why = rulesOf(collection).no?.[what];
  if (why) throw new CliError(why);
}

const PER_PAGE = 20;

async function list(args: string[], flags: Flags): Promise<void> {
  const { json, page, filter, sort, keys } = flags;
  const [collection, ...more] = args;
  if (more.length > 0) throw usage('ls');
  const query = parseQuery({ filter, sort, keys });

  if (!collection) {
    if (filter || sort || keys || page > 1) throw new CliError('--filter, --sort, --keys and --page are for the documents of a collection.', 2);
    const names = await listCollections((await open(flags)).config);
    if (json) printJson(names);
    else printTable(['COLLECTION', ''], names.map(name => [name, rulesOf(name).about]));
    return;
  }

  const { config } = await open(flags);
  const docs = await listDocuments(config, collection, page, PER_PAGE, query).catch((err: unknown) => {
    if (isApiError(err) && err.status === 404) throw new CliError(`No collection ${collection}.`);
    throw err;
  });
  if (json) {
    printJson(docs);
    return;
  }
  if (docs.length === 0) {
    info(page === 1 ? `No documents${filter ? ' match the filter' : ''} in ${collection}.` : `No page ${page} in ${collection}.`);
    return;
  }
  // in the width of the terminal; a pipe gets more
  const { columns, rows, fields, to } = tableOf(docs, process.stdout.columns ?? 200);
  for (const cells of [columns.map(c => c.title), ...rows]) process.stdout.write(`${lineOf(cells, columns).trimEnd()}\n`);
  if (to < fields) info(`${fields - to} more fields: --json shows them all.`);
  if (docs.length === PER_PAGE) info(`More: --page ${page + 1}`);
}

/** Prints a document, whole. It is JSON with or without `--json`: `edit` reads the same text from a pipe. */
async function get(args: string[], flags: Flags): Promise<void> {
  const [collection, id, ...more] = args;
  if (!collection || !id || more.length > 0) throw usage('get');
  const { config } = await open(flags);
  printJson(await findDocument(config, collection, id));
}

async function create(args: string[], flags: Flags): Promise<void> {
  const [collection, ...more] = args;
  if (!collection || more.length > 0) throw usage('new');
  refuse(collection, 'create');
  const { config } = await open(flags);
  // `ulabase data new books < book.json`: a script has no editor
  const id = process.stdin.isTTY
    ? await writeNewDocument(config, collection)
    : await createDocument(config, collection, parseDocument(await text(process.stdin)));
  if (flags.json) printJson({ id, created: id !== null });
  else info(id === null ? 'Nothing was created.' : `Document ${id} created.`);
}

async function edit(args: string[], flags: Flags): Promise<void> {
  const [collection, id, ...more] = args;
  if (!collection || !id || more.length > 0) throw usage('edit');
  refuse(collection, 'update');
  const { config } = await open(flags);
  const doc = await findDocument(config, collection, id);
  let changed: boolean;
  if (process.stdin.isTTY) changed = await editDocument(config, collection, doc._id);
  else {
    const typed = parseDocument(await text(process.stdin));
    changed = await replaceDocument(config, collection, asRead(doc, typed), typed);
  }
  if (flags.json) printJson({ id, changed });
  else info(changed ? `Document ${id} changed.` : 'Nothing was changed.');
}

async function patch(args: string[], flags: Flags): Promise<void> {
  const [collection, id, ...more] = args;
  if (!collection || !id || more.length > 0) throw usage('patch');
  refuse(collection, 'patch');
  const { config } = await open(flags);
  const doc = await findDocument(config, collection, id);
  let changed = true;
  if (process.stdin.isTTY) changed = await writePatch(config, collection, doc._id);
  else await patchDocument(config, collection, doc, parseUpdate(await text(process.stdin)));
  if (flags.json) printJson({ id, changed });
  else info(changed ? `Document ${id} changed.` : 'Nothing was changed.');
}

async function remove(args: string[], flags: Flags): Promise<void> {
  const [collection, id, ...more] = args;
  if (!collection || !id || more.length > 0) throw usage('rm');
  const service = await open(flags);
  const doc = await findDocument(service.config, collection, id);
  if (!flags.yes) {
    if (!process.stdin.isTTY) throw new CliError('Add --yes to delete without being asked.', 2);
    info(JSON.stringify(doc, null, 2));
    if (!(await confirm(`Delete this document of ${collection}, in the service ${service.id}?`))) {
      info('Nothing was deleted.');
      return;
    }
  }
  await deleteDocument(service.config, collection, doc);
  if (flags.json) printJson({ id, deleted: true });
  else info(`Document ${id} deleted.`);
}

const actions: Record<string, Action> = {
  ls: { args: '[collection]', summary: 'List the collections, or the documents of one, the newest first', run: list },
  get: { args: '<collection> <id>', summary: 'Print a document, whole, as JSON', run: get },
  new: { args: '<collection>', summary: 'Write a document in your editor, or read it from a pipe', run: create },
  edit: { args: '<collection> <id>', summary: 'Replace a document, whole', run: edit },
  patch: { args: '<collection> <id>', summary: 'Write an update of a document: only what changes', run: patch },
  rm: { args: '<collection> <id>', summary: 'Delete a document, after asking', run: remove },
};

export function help(): string {
  const rows = Object.entries(actions).map(([name, a]) => [`${COMMAND} ${name} ${a.args}`, a.summary] as const);
  const width = Math.max(...rows.map(([name]) => name.length));
  return `
${COMMAND}: browse and edit the data of a service

  ${COMMAND.padEnd(width)}  Open the screens
${rows.map(([name, summary]) => `  ${name.padEnd(width)}  ${summary}`).join('\n')}

Options
  --srv <id>      The service. Without it, the one of this folder in ${ENVIRONMENTS_FILE};
                  else the screens open on the list of your services.
  --env <name>    The environment to take the service from (default: ${DEFAULT_ENV}).
  --filter <q>    With ls: which documents, '{"city": "Rome"}'
  --sort <q>      With ls: in which order, '{"total": -1}'
  --keys <q>      With ls: which fields, '{"title": 1}'
  --page <n>      With ls: the page to show, of ${PER_PAGE} documents
  --yes           With rm: do not ask
  --json          Print the result as JSON
  --api <url>     Admin node
  --help

It uses the tokens of \`ulabase login\`, or ULABASE_TOKEN. With one you are an administrator of
the service: no permission limits what you read, change or delete.
`;
}

/** The service named on the line, or the one the folder is for. */
export function serviceOf(srv: string | undefined, env: string | undefined, folder: string): string | undefined {
  if (srv) return srv;
  const found = readEnvironments(folder)[env ?? DEFAULT_ENV];
  if (env !== undefined && !found) throw new CliError(`There is no environment ${env} in ${resolve(folder, ENVIRONMENTS_FILE)}. Name the service with --srv.`);
  return found;
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false },
        srv: { type: 'string' },
        env: { type: 'string' },
        api: { type: 'string' },
        page: { type: 'string', default: '1' },
        filter: { type: 'string', default: '' },
        sort: { type: 'string', default: '' },
        keys: { type: 'string', default: '' },
        yes: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    throw new CliError(err instanceof Error ? err.message : String(err), 2);
  }
}

async function run(argv: string[], api: string): Promise<void> {
  const { values, positionals } = parse(argv);
  // exact numbers, such as 1.0 and long integers, need it
  if (!('rawJSON' in JSON)) throw new CliError(`${COMMAND} needs Node.js 22 or later: this is ${process.version}.`);
  const [name, ...args] = positionals;
  // the screens need a terminal: a script that names no action gets the help
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  if (values.help || (name === undefined && !interactive)) {
    process.stdout.write(help());
    return;
  }
  const action = name !== undefined && Object.hasOwn(actions, name) ? actions[name] : undefined;
  if (name !== undefined && !action) {
    throw new CliError(`unknown action: ${COMMAND} ${name}\nAvailable: ${Object.keys(actions).map(a => `${COMMAND} ${a}`).join(', ')}`, 2);
  }
  const page = Number(values.page);
  if (!Number.isInteger(page) || page < 1) throw new CliError('--page takes a number from 1.', 2);

  const { json, filter, sort, keys, yes } = values;
  const srv = serviceOf(values.srv, values.env, process.cwd());
  const node = values.api ?? api;
  if (action) return action.run(args, { json, srv, api: node, page, filter, sort, keys, yes });

  // who is not logged in is told here, before the screen opens
  const tokens = storedAccess(node);
  // loaded only now: the other commands start without React and Ink
  const { openScreens } = await import('./ui/run.js');
  await openScreens(tokens, srv);
}

/** Runs the command with what follows `data` on the line. Returns the exit code. */
export async function cmdData(argv: string[], api: string): Promise<number> {
  // the reader of a pipe may close it before the end, as `head` does: there is nobody left to write to
  process.stdout.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE') process.exit(0);
    throw err;
  });
  try {
    await run(argv, api);
    return 0;
  } catch (err) {
    if (err instanceof CliError) {
      info(err.message);
      return err.exitCode;
    }
    if (isApiError(err)) {
      info(explain(err));
      return 1;
    }
    throw err;
  }
}
