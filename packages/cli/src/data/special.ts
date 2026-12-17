/**
 * The collections whose documents are not like the others: those the platform keeps in every service,
 * and the files. What may be done in each, and what a document must have, is said here once. The
 * functions that write ask `rulesOf`, and the screens show only the keys that work.
 */
import { CliError } from './app.js';

type Fields = Record<string, unknown>;

export interface Rules {
  /** What it holds, beside its name. */
  about: string;
  /** Why a document is not created, replaced, patched or deleted here. One that is missing may be. */
  no?: { create?: string; update?: string; patch?: string; delete?: string };
  /** The document a new one starts from. */
  blank?: Fields;
  /** What to know while writing a document, or a patch. */
  hint?: string;
  patchHint?: string;
  /** Fields the service never returns: they are asked for again when a document is replaced. */
  hidden?: string[];
  /** Throws when a document, new or whole, cannot be stored. */
  check?: (doc: Fields) => void;
  /** The fields every document has: a patch does not take them away. */
  required?: string[];
  /** Throws when a patch cannot be applied. `set` has the fields it gives a value to. */
  checkPatch?: (update: unknown, set: Fields) => void;
  /** Throws when a document cannot be deleted. */
  checkDelete?: (doc: Fields) => void;
}

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const isTexts = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(isText);
// `1.0` is kept as it is written: see `parseExact`
const isNumber = (value: unknown) =>
  typeof value === 'number' || (JSON as unknown as { isRawJSON: (value: unknown) => boolean }).isRawJSON(value);

function must(holds: boolean, message: string): void {
  if (!holds) throw new CliError(message);
}

const ID = 'needs an _id, a text.';
const ROLES = 'roles is a list with at least one name: ["user"].';

/** Whether a name is somewhere in an update: a field, a path, or the new name of a field. */
function names(value: unknown, field: string): boolean {
  const is = (text: string) => text.replace(/^\$/, '').split('.')[0] === field;
  if (typeof value === 'string') return is(value);
  if (Array.isArray(value)) return value.some(v => names(v, field));
  return isFields(value) && Object.entries(value).some(([key, inside]) => is(key) || names(inside, field));
}

const users: Rules = {
  about: 'who signs in, with their roles',
  blank: { _id: '', password: '', roles: ['user'] },
  hint: 'password and roles are required. The service hides the password it has: write a new one, or go back and use patch.',
  patchHint: 'The password stays if you do not name it. To change it: {"password": "a new one"}',
  hidden: ['password'],
  required: ['password', 'roles'],
  check(doc) {
    must(isText(doc['_id']), `A user ${ID}`);
    must(isText(doc['password']), 'A user needs a password. The service never shows the one it has: write a new one, or use patch to keep it.');
    must(isTexts(doc['roles']), ROLES);
  },
  checkPatch(update, set) {
    // the service hashes the password only here: under an operator it would be stored as it is typed
    const { password, ...others } = isFields(update) ? update : { password: undefined, update };
    const operators = Object.entries(others).filter(([key]) => key.startsWith('$') || key === 'update' && !isFields(update));
    must(!operators.some(([, value]) => names(value, 'password')), 'Write the password outside the operators, {"password": "a new one"}: the service hashes it only there.');
    must(!Object.keys(others).some(key => key.startsWith('password.')), 'The password is a text.');
    must(password === undefined || isText(password), 'The password is a text, and not an empty one.');
    must(!('roles' in set) || isTexts(set['roles']), ROLES);
  },
};

const acl: Rules = {
  about: 'the permissions: who may do what',
  blank: { _id: '', roles: ['user'], predicate: "path-prefix('/books') and method(GET)", priority: 100 },
  hint: 'roles, predicate and priority are required. A permission works within 20 seconds.',
  patchHint: 'Only what changes: {"priority": 200}. Write mongo and apiKeys whole: the service checks them only so.',
  required: ['roles', 'predicate', 'priority'],
  check(doc) {
    must(isText(doc['_id']), `A permission ${ID}`);
    must(isTexts(doc['roles']), ROLES);
    must(isText(doc['predicate']), "predicate is a text: \"path-prefix('/books') and method(GET)\".");
    must(isNumber(doc['priority']), 'priority is a number: the higher ones are tried first.');
  },
  checkPatch(update, set) {
    must(isFields(update), 'A permission takes an update document, not a pipeline.');
    must(!('roles' in set) || isTexts(set['roles']), ROLES);
    must(!('predicate' in set) || isText(set['predicate']), 'predicate is a text.');
    must(!('priority' in set) || isNumber(set['priority']), 'priority is a number.');
    const part = Object.entries(update as Fields)
      .flatMap(([key, value]) => (key.startsWith('$') && isFields(value) ? Object.keys(value) : [key]))
      .find(path => /^(mongo|apiKeys)\./.test(path));
    must(part === undefined, `Write ${part?.split('.')[0]} whole, not ${part}: the service checks it only so.`);
  },
};

const schemas: Rules = {
  about: 'the JSON schemas that documents must match',
  no: { patch: 'A schema is never patched: write it whole, with update.' },
  blank: {
    _id: '',
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    properties: { title: { type: 'string' } },
    required: ['title'],
  },
  hint: 'A JSON Schema, draft-07. It holds for the next writes: documents already stored are not checked again.',
  check: doc => must(isText(doc['_id']), `A schema ${ID}`),
};

const graphql: Rules = {
  about: 'the GraphQL applications',
  blank: {
    _id: '',
    descriptor: { name: '', description: '', enabled: true, uri: '' },
    schema: 'type Query { books: [Book] } type Book { _id: String title: String }',
    mappings: { Query: { books: { db: '', collection: 'books' } } },
  },
  hint: 'descriptor, schema and mappings. db is the id of the service.',
  required: ['descriptor', 'schema', 'mappings'],
  check(doc) {
    must(isText(doc['_id']), `A GraphQL application ${ID}`);
    must(isFields(doc['descriptor']), 'descriptor is an object: {"name": "Shop", "enabled": true, "uri": "shop"}.');
    must(isText(doc['schema']), 'schema is a text, in the GraphQL language.');
    must(isFields(doc['mappings']), 'mappings is an object: for each type, where its fields come from.');
  },
  checkPatch: update => must(isFields(update), 'A GraphQL application takes an update document, not a pipeline.'),
};

const teams: Rules = {
  about: 'the teams, with their members',
  blank: { name: '', members: [{ userId: '', role: 'owner' }] },
  hint: 'name and members are required. Each member has a userId, the _id of a user, and a role.',
  required: ['name', 'members'],
  check(doc) {
    must(isText(doc['name']), 'A team needs a name.');
    checkMembers(doc['members']);
  },
  checkPatch(_update, set) {
    if ('members' in set) checkMembers(set['members']);
  },
  checkDelete(doc) {
    const members = doc['members'];
    must(!Array.isArray(members) || members.length <= 1, 'This team has other members: take them out first.');
  },
};

function checkMembers(members: unknown): void {
  const all = Array.isArray(members) ? (members as unknown[]) : [];
  must(
    all.length > 0 && all.every(m => isFields(m) && isText(m['userId']) && isText(m['role'])),
    'members is a list: [{"userId": "ada@example.com", "role": "owner"}].'
  );
  must(all.some(m => isFields(m) && m['role'] === 'owner'), 'A team needs an owner among its members.');
}

const onlyDelete = (about: string, why: string, patch = why): Rules => ({ about, no: { create: why, update: why, patch } });

/** In the order they are listed. */
const SPECIAL = new Map<string, Rules>([
  ['users', users],
  ['acl', acl],
  ['schemas', schemas],
  ['gql-apps', graphql],
  ['teams', teams],
  ['apiKeys', onlyDelete('the API keys. Deleting one revokes it', 'A key is issued by POST /keys, which shows it once. Here it can be revoked: delete it.')],
  ['auth_invitations', onlyDelete('the invitations not accepted yet', 'The service writes the invitations. Here they can be read and deleted.')],
  ['oauth_codes', onlyDelete('the codes of the sign-ins in progress', 'The service writes these codes. Here they can be read and deleted.')],
]);

const FILES = onlyDelete('files', 'The service writes what describes a file. Here it can be read and deleted.');
const PLAIN: Rules = { about: '' };

/** Whether a collection holds files. Their documents describe a content that is elsewhere. */
export const isBucket = (collection: string) => collection.endsWith('.files');

export const isSpecial = (collection: string) => SPECIAL.has(collection);

export const rulesOf = (collection: string): Rules => SPECIAL.get(collection) ?? (isBucket(collection) ? FILES : PLAIN);

/** Those of the app first, by name. Then those of the platform, in an order of their own. */
export function inOrder(collections: string[]): string[] {
  const own = collections.filter(name => !isSpecial(name)).sort((a, b) => a.localeCompare(b));
  return [...own, ...[...SPECIAL.keys()].filter(name => collections.includes(name))];
}

/** Throws when a patch cannot be applied to a document of this collection. Returns the fields it gives a value to. */
export function checkPatch(collection: string, update: unknown): Fields {
  const { required = [], checkPatch: check } = rulesOf(collection);
  const at = (operator: string) => (isFields(update) && isFields(update[operator]) ? (update[operator] as Fields) : {});
  const gone = required.find(field => field in at('$unset') || field in at('$rename'));
  must(gone === undefined, `${gone} is required: it cannot be taken away.`);
  const plain = isFields(update) ? Object.fromEntries(Object.entries(update).filter(([key]) => !key.startsWith('$'))) : {};
  const set = { ...plain, ...at('$set') };
  check?.(update, set);
  return set;
}
