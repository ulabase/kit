import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { AuthConfig } from '@ulabase/kit';
import { createCollection, idOf, listCollections, listDocuments, parseQuery } from '../../../data/collections.js';

/** A service with these collections, which keeps the requests it was sent. */
function serviceWith(names: string[]) {
  const requests: string[] = [];
  const config: AuthConfig = {
    apiBaseUrl: 'https://c0ffee.ulabase.app',
    getToken: () => 'ulak_test',
    onError: () => {},
    transport: async (url, init) => {
      const { pathname, search, searchParams } = new URL(url);
      requests.push(`${init?.method ?? 'GET'} ${pathname}${search}`);
      if (init?.method === 'PUT') {
        return pathname === '/stats'
          ? Response.json({ message: '/stats is a path of the platform' }, { status: 400 })
          : new Response(null, { status: 201 });
      }
      const size = Number(searchParams.get('pagesize'));
      const start = (Number(searchParams.get('page')) - 1) * size;
      return Response.json(pathname === '/' ? names.slice(start, start + size) : []);
    },
  };
  return { config, requests };
}

test('lists every page of collections, those of the platform last', async () => {
  const many = Array.from({ length: 120 }, (_, i) => `c${String(i).padStart(3, '0')}`);
  const { config } = serviceWith(['users', 'acl', '_constraints', ...many]);
  assert.deepEqual(await listCollections(config), [...many, 'users', 'acl']);
});

test('creates a collection, and never one that exists', async () => {
  const { config, requests } = serviceWith(['orders']);
  await createCollection(config, 'books');
  assert.equal(requests.at(-1), 'PUT /books');

  await assert.rejects(createCollection(config, 'orders'), /already exists/);
  await assert.rejects(createCollection(config, 'a/b'), /no spaces/);
  await assert.rejects(createCollection(config, 'stats'), /path of the platform/);
  assert.deepEqual(requests.filter(r => r.startsWith('PUT')), ['PUT /books', 'PUT /stats']);
});

test('reads a page of documents, with the query when there is one', async () => {
  const { config, requests } = serviceWith([]);
  await listDocuments(config, 'orders', 2, 15);
  assert.equal(requests[0], 'GET /orders?page=2&pagesize=15');

  const keysOf = async (keys: string) => {
    await listDocuments(config, 'orders', 1, 15, { filter: '{"city":"Rome"}', sort: '{"total":-1}', keys });
    const params = new URLSearchParams(requests.at(-1)!.split('?')[1]);
    assert.equal(params.get('filter'), '{"city":"Rome"}');
    assert.equal(params.get('sort'), '{"total":-1,"_id":-1}');
    return params.get('keys');
  };
  // the _etag always comes, whatever the projection
  assert.equal(await keysOf('{"title":1}'), '{"title":1,"_etag":1}');
  assert.equal(await keysOf('{"_id":1}'), '{"_id":1,"_etag":1}');
  assert.equal(await keysOf('{"notes":0,"_etag":0}'), '{"notes":0}');
  assert.equal(await keysOf(''), null);
});

test('each part of a query is a JSON document, or nothing', () => {
  const none = { filter: '', sort: '', keys: '' };
  assert.deepEqual(parseQuery({ ...none, filter: '  ' }), none);
  assert.equal(parseQuery({ ...none, filter: ' {"a": {"$gt": 1}} ' }).filter, '{"a": {"$gt": 1}}');
  for (const wrong of ['a', '[1]', '12', 'null', '{a: 1}']) {
    assert.throws(() => parseQuery({ ...none, filter: wrong }), /Filter takes a JSON document/);
    assert.throws(() => parseQuery({ ...none, sort: wrong }), /Sort takes a JSON document/);
    assert.throws(() => parseQuery({ ...none, keys: wrong }), /Keys takes a JSON document/);
  }
  assert.throws(() => parseQuery({ ...none, keys: '{"_id":0}' }), /cannot leave out the _id/);
});

test('an id on one line', () => {
  assert.equal(idOf({ _id: { $oid: '6941a7c25f1e4b0c9d3a7e10' } }), '6941a7c25f1e4b0c9d3a7e10');
  assert.equal(idOf({ _id: 'mon-07' }), 'mon-07');
  assert.equal(idOf({ _id: 12 }), '12');
});

test('the _id decides among documents with the same value, or pages would overlap', async () => {
  const { config, requests } = serviceWith([]);
  const sent = async (sort: string) => {
    await listDocuments(config, 'orders', 1, 15, { filter: '', sort, keys: '' });
    return new URL(requests.at(-1)!.split(' ')[1]!, config.apiBaseUrl).searchParams.get('sort');
  };
  assert.equal(await sent('{ "state": 1 }'), '{ "state": 1,"_id":-1}');
  assert.equal(await sent('{"z": 1, "2024": -1}'), '{"z": 1, "2024": -1,"_id":-1}');
  assert.equal(await sent('{"state": 1, "_id": 1}'), '{"state": 1, "_id": 1}');
  assert.equal(await sent('{}'), '{}');
});
