import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { ListedService } from '../../../services.js';
import { createDocument, patchDocument } from '../../../data/documents.js';
import { connect, listServices, pick } from '../../../data/services.js';
import type { Access, Service } from '../../../data/services.js';

const listed = (id: string, plan = 'free'): ListedService => ({ _id: id, name: `name-${id}`, plan, org: { _id: 'o1' } });

/** A token of a service that ends after these seconds. */
const jwt = (name: string, seconds: number) =>
  `${name}.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds })).toString('base64url')}.x`;

/** A token that reaches these services. Each service token it gives lasts as long as the next of `lasting`. */
function tokenFor(name: string, ids: string[], lasting: number[] = [900]) {
  const calls: string[] = [];
  const access: Access = {
    listServices: async () => ids.map(id => listed(id)),
    fetch: async () => Response.json({ valid: true }),
    serviceToken: async id => {
      calls.push(id);
      const seconds = lasting.length > 1 ? lasting.shift()! : lasting[0]!;
      return { token: jwt(`${name}${calls.length}`, seconds), url: `https://${id}.ulabase.app/`, node: 'n' };
    },
  };
  return { access, calls };
}

const refusal = { status: 401, message: 'Unauthorized' };
const revoked: Access = {
  listServices: () => Promise.reject(refusal),
  fetch: async () => Response.json({ valid: true }),
  serviceToken: () => Promise.reject(refusal),
};

test('a service several tokens reach is listed once, and opened with the narrowest', async () => {
  const wide = tokenFor('wide', ['aaa', 'bbb', 'ccc']);
  const narrow = tokenFor('narrow', ['bbb']);
  const { services, refused } = await listServices([wide.access, revoked, narrow.access]);
  assert.deepEqual(services.map(s => s._id), ['aaa', 'bbb', 'ccc']);
  assert.equal(refused, 1);

  const config = await connect(pick(services, 'bbb'));
  assert.equal(config.apiBaseUrl, 'https://bbb.ulabase.app');
  assert.match((await config.getToken!())!, /^narrow1\./);
  assert.equal(wide.calls.length, 0);
});

test('when a token stops working the next one is tried', async () => {
  const wide = tokenFor('wide', ['aaa', 'bbb']);
  const service = { ...listed('aaa'), access: [revoked, wide.access] };
  assert.match((await (await connect(service)).getToken!())!, /^wide1\./);
  await assert.rejects(connect({ ...service, access: [revoked] }), /None of your tokens opens/);
});

test('only when no token works is it a failure', async () => {
  await assert.rejects(listServices([revoked, revoked]), /does not accept your tokens.*ulabase login/);
  const down: Access = { ...revoked, listServices: () => Promise.reject({ status: 0, message: 'offline' }) };
  await assert.rejects(listServices([tokenFor('a', ['aaa']).access, down]), { status: 0 });
});

test('a token about to end is replaced, once for requests made together', async () => {
  // the first lasts less than the margin
  const { access, calls } = tokenFor('t', ['aaa'], [30, 900]);
  const config = await connect({ ...listed('aaa'), access: [access] });
  const tokens = await Promise.all([config.getToken!(), config.getToken!()]);
  assert.ok(tokens.every(token => token?.startsWith('t2.')));
  assert.match((await config.getToken!())!, /^t2\./);
  assert.equal(calls.length, 2);
});

test('the only service needs no name, several do', () => {
  const [one, two] = [{ ...listed('aaa'), access: [] }, { ...listed('bbb'), access: [] }];
  assert.equal(pick([one], undefined), one);
  assert.equal(pick([one, two], 'bbb'), two);
  assert.throws(() => pick([one, two], undefined), /--srv: aaa \(name-aaa\), bbb/);
  assert.throws(() => pick([one], 'zzz'), /reaches a service zzz/);
  assert.throws(() => pick([], undefined), /no service yet/);
});

test('an Enterprise service is not opened', async () => {
  await assert.rejects(connect({ ...listed('aaa', 'dedicated'), access: [] }), /more than one database/);
});

test('a predicate is read by Ulabase before a permission is saved', async () => {
  const asked: string[] = [];
  const access: Access = {
    listServices: async () => [],
    serviceToken: async () => ({ token: 'a.b.c', url: 'https://c0ffee.ulabase.app', node: 'n' }),
    fetch: async (_path, init) => {
      asked.push(String(init?.body));
      return Response.json({ valid: false, error: 'Unexpected token x' });
    },
  };
  const config = await connect({ _id: 'c0ffee', plan: 'free', org: { _id: 'o' }, access: [access] } as unknown as Service);
  // right for what the app can see: Ulabase has the last word
  const permission = { _id: 'a', roles: ['user'], predicate: "path('/a')", priority: 1 };
  await assert.rejects(createDocument(config, 'acl', permission), /The predicate is wrong: Unexpected token x/);
  await assert.rejects(patchDocument(config, 'acl', permission, { $set: { predicate: "path('/b')" } }), /predicate is wrong/);
  assert.equal(asked.length, 2);
});
