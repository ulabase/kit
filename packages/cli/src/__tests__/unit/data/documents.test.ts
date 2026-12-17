import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'vitest';
import type { AuthConfig } from '@ulabase/kit';
import {
  asRead,
  createDocument,
  deleteDocument,
  documentPath,
  parseDocument,
  parseUpdate,
  patchDocument,
  replaceDocument,
} from '../../../data/documents.js';
import { CliError } from '../../../data/app.js';
import type { Document } from '../../../data/collections.js';
import { defaultEditor, editDocument, textToReplace, writeNewDocument, writePatch } from '../../../data/editor.js';

const ETAG = { $oid: '6941a7c25f1e4b0c9d3a7e99' };
const STORED = `{"_id":"mat","price":1.0,"stock":12345678901234567890,"tags":["a"],"old":true,"_etag":${JSON.stringify(ETAG)}}`;

/** A service with one document. It answers the writes with these statuses, then with success. */
function serviceWith(...statuses: number[]) {
  const writes: { request: string; ifMatch: string | null; body: string }[] = [];
  const config: AuthConfig = {
    apiBaseUrl: 'https://c0ffee.ulabase.app',
    getToken: () => 'ulak_test',
    onError: () => {},
    transport: async (url, init) => {
      const { pathname, search } = new URL(url);
      if (!init?.method || init.method === 'GET') return new Response(STORED);
      const headers = new Headers(init.headers);
      writes.push({
        request: `${init.method} ${pathname}${search}`,
        ifMatch: headers.get('If-Match'),
        body: String(init.body ?? ''),
      });
      const status = statuses.shift();
      if (status) return Response.json({ message: 'refused by a rule' }, { status });
      return new Response(null, { status: 200, headers: { Location: 'https://c0ffee.ulabase.app/books/new%20id' } });
    },
  };
  return { config, writes };
}

/** An editor that writes these texts, one each time it opens, and keeps what it was shown. */
function editorThat(...edits: ((text: string) => string)[]) {
  const shown: string[] = [];
  const files: string[] = [];
  const open = async (file: string) => {
    const text = await readFile(file, 'utf8');
    shown.push(text);
    files.push(file);
    const next = edits.shift();
    if (next) await writeFile(file, next(text));
  };
  return { open, shown, files };
}

test('the address says the type of an id', () => {
  assert.equal(documentPath('books', { $oid: '6941a7c25f1e4b0c9d3a7e10' }), '/books/6941a7c25f1e4b0c9d3a7e10');
  assert.equal(documentPath('books', '6941a7c25f1e4b0c9d3a7e10'), '/books/6941a7c25f1e4b0c9d3a7e10?id_type=STRING');
  assert.equal(documentPath('books', 'a/b'), '/books/a%2Fb');
  assert.equal(documentPath('books', 12), '/books/12?id_type=NUMBER');
  assert.throws(() => documentPath('books', '*'), /cannot be changed/);
});

test('a replacement sends the whole document, its numbers as they were, if it is still the one read', async () => {
  const { config, writes } = serviceWith();
  const { open, shown, files } = editorThat(text => text.replace('"a"', '"b"').replace(/,\s*"old": true/, ''));
  assert.equal(await editDocument(config, 'books', 'mat', open), true);

  assert.match(shown[0]!, /"price": 1\.0,\s+"stock": 12345678901234567890/);
  assert.doesNotMatch(shown[0]!, /_etag/);
  assert.deepEqual(writes, [
    {
      request: 'PUT /books/mat?checkEtag',
      ifMatch: ETAG.$oid,
      body: '{"_id":"mat","price":1.0,"stock":12345678901234567890,"tags":["b"]}',
    },
  ]);
  assert.equal(existsSync(files[0]!), false);
});

test('the _id of a document cannot change', async () => {
  const { config, writes } = serviceWith();
  const { open, shown } = editorThat(text => text.replace('"mat"', '"rug"'));
  assert.equal(await editDocument(config, 'books', 'mat', open), false);
  assert.match(shown[1]!, /ERROR: The _id of a document cannot change/);
  assert.equal(writes.length, 0);
});

test('a patch sends the update as it was written, with the document to look at above it', async () => {
  const { config, writes } = serviceWith();
  const update = '{"price":2.0,"$inc":{"stock":-1},"$unset":{"old":""}}';
  const { open, shown } = editorThat(text => text.replace(/\{\n {2}\n\}\s*$/, update));
  assert.equal(await writePatch(config, 'books', 'mat', open), true);
  assert.match(shown[0]!, /\/\/ {3}"price": 1\.0,/);
  assert.deepEqual(writes, [{ request: 'PATCH /books/mat?checkEtag', ifMatch: ETAG.$oid, body: update }]);
});

test('an update is a document with something in it, or a pipeline', () => {
  assert.equal(JSON.stringify(parseUpdate('[{"$set":{"a":1.0}}]')), '[{"$set":{"a":1.0}}]');
  assert.throws(() => parseUpdate('{}'), /empty/);
  assert.throws(() => parseUpdate('[1'), /not JSON/);
  assert.throws(() => parseUpdate('12'), /JSON object/);
});

test('closing the editor without changes sends nothing', async () => {
  const { config, writes } = serviceWith();
  assert.equal(await editDocument(config, 'books', 'mat', editorThat().open), false);
  assert.equal(await writeNewDocument(config, 'books', editorThat(() => '').open), null);
  assert.equal(writes.length, 0);
});

test('a text that cannot be sent comes back with the reason', async () => {
  const { config, writes } = serviceWith(400);
  const { open, shown } = editorThat(
    () => '{"title": }',
    // everywhere: the reason above the document quotes it
    text => text.replaceAll('{"title": }', '{"title": "x"}'),
    text => text.replace('"x"', '"Mat"')
  );
  assert.equal(await writeNewDocument(config, 'books', open), 'new id');
  assert.match(shown[1]!, /ERROR: This is not JSON[^]*\{"title": \}/);
  assert.match(shown[2]!, /ERROR: The service refused it: refused by a rule/);
  assert.deepEqual(writes.map(w => w.body), ['{"title":"x"}', '{"title":"Mat"}']);
});

test('the editor is Vim where it is, before the reduced vi', () => {
  const among = (...commands: string[]) => defaultEditor('linux', command => commands.includes(command));
  assert.equal(among('vi', 'vim', 'nano'), 'vim');
  assert.equal(among('vi', 'nano'), 'vi');
  assert.equal(among('nano'), 'nano');
  assert.equal(among(), 'vi');
  assert.equal(defaultEditor('win32'), 'notepad');
});

test('a document somebody else changed is not deleted', async () => {
  const { config } = serviceWith(412);
  await assert.rejects(deleteDocument(config, 'books', { _id: 'mat', _etag: ETAG }), /mat: Somebody changed/);
});

const ADA = { _id: 'ada', roles: ['user'], profile: { name: 'Ada' }, _etag: ETAG };

test('a user is replaced only with a password and roles', async () => {
  const { config, writes } = serviceWith();
  const { _etag, ...ada } = ADA;
  // as the editor opens it: the password is there to fill in
  assert.equal(Object.keys(JSON.parse(textToReplace('users', ADA)) as object).join(), '_id,password,roles,profile');
  assert.equal(await replaceDocument(config, 'users', ADA, JSON.parse(textToReplace('users', ADA))), false);

  await assert.rejects(replaceDocument(config, 'users', ADA, { ...ada, roles: ['admin'] }), /needs a password/);
  await assert.rejects(replaceDocument(config, 'users', ADA, { ...ada, roles: ['admin'], password: '' }), /needs a password/);
  await assert.rejects(replaceDocument(config, 'users', ADA, { password: 'a new one' }), /roles is a list/);
  await assert.rejects(createDocument(config, 'users', { password: 'a new one', roles: ['user'] }), /_id/);
  assert.equal(writes.length, 0);

  assert.equal(await replaceDocument(config, 'users', ADA, { ...ada, password: 'a new one' }), true);
  assert.equal(writes[0]!.request, 'PUT /users/ada?checkEtag');
  assert.equal((JSON.parse(writes[0]!.body) as { password: string }).password, 'a new one');
});

test('the password of a user never goes under an operator, where the service does not hash it', async () => {
  const { config, writes } = serviceWith();
  const refused = [
    { $set: { password: 'x' } },
    { $set: { 'password.a': 'x' } },
    { $unset: { password: '' } },
    { $rename: { password: 'old' } },
    { $rename: { nickname: 'password' } },
    { password: 'x', $set: { password: 'y' } },
    { password: '' },
    { password: 12 },
    { roles: 'admin' },
    { $set: { roles: [] } },
    { $unset: { roles: '' } },
    [{ $set: { password: 'x' } }],
    [{ $unset: 'password' }],
  ];
  for (const update of refused) {
    await assert.rejects(patchDocument(config, 'users', ADA, update), CliError, JSON.stringify(update));
  }
  assert.equal(writes.length, 0);
  for (const update of [{ password: 'x' }, { roles: ['admin'] }, { $set: { 'profile.name': 'A' } }, { $push: { roles: 'editor' } }]) {
    await patchDocument(config, 'users', ADA, update);
  }
  assert.equal(writes.length, 4);
});

test('a permission keeps what it needs, and its blocks are written whole', async () => {
  const { config, writes } = serviceWith();
  const permission = { _id: 'readBooks', roles: ['user'], predicate: "path('/books')", priority: 100 };
  await createDocument(config, 'acl', permission);
  // a number with its decimals is kept as it is typed
  await createDocument(config, 'acl', parseDocument(JSON.stringify(permission).replace('100', '1.0')));
  assert.equal(writes.length, 2);
  for (const field of ['_id', 'roles', 'predicate', 'priority']) {
    await assert.rejects(createDocument(config, 'acl', { ...permission, [field]: undefined }), CliError);
  }
  await assert.rejects(patchDocument(config, 'acl', permission, { 'mongo.readFilter': {} }), /Write mongo whole/);
  await assert.rejects(patchDocument(config, 'acl', permission, { $set: { 'mongo.readFilter': {} } }), /Write mongo whole/);
  await patchDocument(config, 'acl', permission, { mongo: { readFilter: { owner: '@user._id' } } });
  assert.equal(writes.length, 3);
});

test('each other special collection takes only what it can', async () => {
  const { config, writes } = serviceWith();
  const schema = { _id: 'book', type: 'object' };
  await assert.rejects(patchDocument(config, 'schemas', schema, { type: 'array' }), /never patched/);
  await assert.rejects(createDocument(config, 'apiKeys', { name: 'mine' }), /POST \/keys/);
  await assert.rejects(createDocument(config, 'gql-apps', { descriptor: {}, schema: 'x', mappings: {} }), /_id/);
  await assert.rejects(createDocument(config, 'teams', { name: 'A', members: [{ userId: 'ada', role: 'member' }] }), /owner/);
  const team = { _id: 'a', name: 'A', members: [{ userId: 'ada', role: 'owner' }, { userId: 'bob', role: 'member' }] };
  await assert.rejects(deleteDocument(config, 'teams', team), /other members/);
  await assert.rejects(patchDocument(config, 'images.files', schema, { a: 1 }), /read and deleted/);
  assert.equal(writes.length, 0);

  await replaceDocument(config, 'schemas', schema, { ...schema, title: 'Book' });
  await deleteDocument(config, 'apiKeys', { _id: 'k', _etag: ETAG });
  // a file has its _etag among its metadata
  await deleteDocument(config, 'images.files', { _id: 'logo', metadata: { _etag: ETAG } });
  assert.deepEqual(writes.map(w => w.request), ['PUT /schemas/book', 'DELETE /apiKeys/k?checkEtag', 'DELETE /images.files/logo?checkEtag']);
});

test('a document from a file is written on the version the file was read from', async () => {
  const now = parseDocument(STORED) as Document;
  const old = { $oid: '6941a7c25f1e4b0c9d3a7e00' };

  // somebody wrote after the file was made: the service refuses it
  const { config, writes } = serviceWith(412);
  const typed = { _id: 'mat', price: 2, _etag: old };
  await assert.rejects(replaceDocument(config, 'books', asRead(now, typed), typed), /changed this document in the meantime/);
  assert.equal(writes[0]!.ifMatch, old.$oid);
  // it goes in the header: the service ignores one in the body
  assert.doesNotMatch(writes[0]!.body, /_etag/);

  // a file that says no version, or not a real one: the version of now
  assert.equal(asRead(now, { price: 2 }), now);
  assert.equal(asRead(now, { price: 2, _etag: 'x' }), now);
});
